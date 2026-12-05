import { Injectable } from '@nestjs/common';
import {
  type Actor,
  AgentLogins,
  BaseService,
  Database,
  RuleViolation,
  SecretBox,
  StaleVersion,
} from '../../platform';
import { ModaBrowserGateway } from './moda-browser.gateway';
import { PenpotGateway } from './penpot.gateway';
import type { PenpotTokenInput } from './penpot.input';
import { PenpotQuery } from './penpot.query';
import { PenpotMemberRepository, PenpotSettingRepository } from './penpot.repository';
import type { PenpotSettingsView } from './penpot.view';
import { PenpotSetting } from './penpot-setting';

// Penpot 설정 쓰기 (docs/작업장.md 13.7): 접근 토큰 넣기 · 지우기, 연결 확인(토큰으로 내 프로필 읽기), 서버 키 교체.
// Penpot 호출은 트랜잭션 밖이다
@Injectable()
export class PenpotSettingService extends BaseService {
  constructor(
    db: Database,
    private readonly box: SecretBox,
    private readonly penpot: PenpotGateway,
    private readonly query: PenpotQuery,
    private readonly browser: ModaBrowserGateway,
    private readonly logins: AgentLogins,
  ) {
    super(db);
  }

  /** 한 번에 하나만 (한 프로세스 안): 두 번 누르면 같은 연결을 기다린다 */
  private connecting: Promise<PenpotSettingsView> | null = null;

  async save(actor: Actor, req: PenpotTokenInput): Promise<PenpotSettingsView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.transaction(async (tx) => {
      const repo = new PenpotSettingRepository(tx);
      const found = await repo.ofSpace(spaceId, true);
      if (found) found.assertVersion(req.version ?? 0);
      else if (req.version !== null)
        throw new StaleVersion('다른 곳에서 먼저 바뀌었어요. 새로 불러온 뒤 다시 해 주세요');
      const setting = found ?? PenpotSetting.open(spaceId, new Date());
      setting.setToken(this.box, req.token, new Date());
      await repo.save(setting);
    });
    return this.query.settings(actor);
  }

  /** 토큰으로 Penpot의 내 프로필을 읽어 본다. 결과는 설정에 남는다 */
  async check(actor: Actor): Promise<PenpotSettingsView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const token = await this.transaction(async (tx) => {
      const setting = await new PenpotSettingRepository(tx).ofSpace(spaceId);
      return setting ? ([setting.token(this.box), setting.modaToken(this.box)] as const) : null;
    });
    let email: string | null = null;
    let error: string | null = null;
    if (!this.penpot.origin) error = 'Penpot 주소(MOIDA_PENPOT_URL)가 없어요';
    else if (!token?.[0]) error = '접근 토큰이 없어요';
    else
      try {
        const profile = await this.penpot.profile(token[0]);
        if (profile) email = profile.email;
        else error = '맞지 않는 접근 토큰이에요';
      } catch (e) {
        error = PenpotSettingService.text(e);
      }
    // Moda가 연결돼 있으면 그 토큰도 (W3f-0)
    let modaError: string | null = null;
    if (token?.[1] && this.penpot.origin)
      try {
        const moda = await this.penpot.profile(token[1]);
        if (!moda) modaError = 'Moda 에이전트의 토큰이 맞지 않아요. 다시 연결해 주세요';
      } catch (e) {
        modaError = PenpotSettingService.text(e);
      }
    await this.transaction(async (tx) => {
      const repo = new PenpotSettingRepository(tx);
      const setting = await repo.ofSpace(spaceId, true);
      if (!setting) return;
      setting.checked(email, error, new Date());
      if (setting.modaProfileId) setting.modaChecked(modaError, new Date());
      await repo.save(setting);
    });
    return this.query.settings(actor);
  }

  /**
   * Moda 연결 (W3f-0): 서버 브라우저의 새 컨텍스트에서 Moda로 Penpot에 로그인해 접근 토큰 · MCP 키를 받아 잠가 둔다.
   * 관리자의 토큰이 먼저 있어야 한다 (Moda를 팀에 넣는 것은 관리자 토큰). 브라우저 · Penpot 호출은 트랜잭션 밖
   */
  connectModa(actor: Actor): Promise<PenpotSettingsView> {
    actor.assertOwner();
    this.connecting ??= this.connectOnce(actor).finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private async connectOnce(actor: Actor): Promise<PenpotSettingsView> {
    const spaceId = actor.requireSpace();
    const origin = this.penpot.origin;
    const token = await this.transaction(async (tx) =>
      (await new PenpotSettingRepository(tx).ofSpace(spaceId))?.token(this.box),
    );
    if (!origin || !token)
      throw new RuleViolation('Penpot 연결(주소 · 관리자 토큰)이 먼저 있어야 해요').because(
        'penpot_off',
      );
    if (!(await this.browser.reachable()))
      throw new RuleViolation('서버 브라우저가 꺼져 있어요').because('browser_off');
    let error: string | null = null;
    let got: Awaited<ReturnType<ModaBrowserGateway['login']>> | null = null;
    try {
      got = await this.browser.login(origin, (url) => {
        const ticketed = new URL(url);
        ticketed.searchParams.set('agent_ticket', this.logins.issue(spaceId, new Date()));
        return ticketed.toString();
      });
    } catch (e) {
      error = PenpotSettingService.text(e);
    }
    if (got && got.mcpKey === null)
      throw new RuleViolation('Penpot 2.19 이상이어야 해요 (MCP가 없는 판)').because('penpot_old');
    await this.transaction(async (tx) => {
      const repo = new PenpotSettingRepository(tx);
      const setting = await repo.ofSpace(spaceId, true);
      if (!setting) return;
      if (got?.mcpKey) setting.connectModa(this.box, { ...got, mcpKey: got.mcpKey }, new Date());
      else setting.modaChecked(error, new Date());
      await repo.save(setting);
    });
    return this.query.settings(actor);
  }

  /** Moda 연결 끊기: 잠가 둔 토큰 · 키를 지운다 (Penpot의 계정은 그대로, 다음 맞추기에서 팀에서 빠진다) */
  async forgetModa(actor: Actor): Promise<PenpotSettingsView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.transaction(async (tx) => {
      const repo = new PenpotSettingRepository(tx);
      const setting = await repo.ofSpace(spaceId, true);
      if (!setting) return;
      setting.forgetModa(new Date());
      await repo.save(setting);
    });
    return this.query.settings(actor);
  }

  private static text(e: unknown): string {
    return e instanceof Error ? e.message : String(e);
  }

  /** 서버 키 교체: 접근 토큰 · 초대 토큰을 지금 키로 다시 잠근다 (SecretRotation) */
  async resealSecrets(actor: Actor): Promise<number> {
    actor.assertOwnerOrSystem();
    return this.transaction(async (tx) => {
      let count = 0;
      const settings = new PenpotSettingRepository(tx);
      for (const one of await settings.all())
        if (one.reseal(this.box)) {
          await settings.save(one);
          count++;
        }
      const members = new PenpotMemberRepository(tx);
      for (const one of await members.all())
        if (one.reseal(this.box)) {
          await members.save(one);
          count++;
        }
      return count;
    });
  }
}
