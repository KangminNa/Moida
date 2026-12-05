import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database, SecretBox, StaleVersion } from '../../platform';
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
  ) {
    super(db);
  }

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
    const token = await this.transaction(async (tx) =>
      (await new PenpotSettingRepository(tx).ofSpace(spaceId))?.token(this.box),
    );
    let email: string | null = null;
    let error: string | null = null;
    if (!this.penpot.origin) error = 'Penpot 주소(MOIDA_PENPOT_URL)가 없어요';
    else if (!token) error = '접근 토큰이 없어요';
    else
      try {
        const profile = await this.penpot.profile(token);
        if (profile) email = profile.email;
        else error = '맞지 않는 접근 토큰이에요';
      } catch (e) {
        error = e instanceof Error ? e.message : String(e);
      }
    await this.transaction(async (tx) => {
      const repo = new PenpotSettingRepository(tx);
      const setting = await repo.ofSpace(spaceId, true);
      if (!setting) return;
      setting.checked(email, error, new Date());
      await repo.save(setting);
    });
    return this.query.settings(actor);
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
