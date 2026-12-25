import { Injectable } from '@nestjs/common';
import { type Actor, Conflict, Database, EntityService, type Sql } from '../../platform';
import { CheckCommandQuery } from '../check-command/check-command.query';
import { Hub } from '../computer/hub';
import { HubLinks } from '../link/hub-links';
import { HubRelay } from '../link/hub-relay';
import { Check } from './check';
import type { CheckStateInput } from './check.input';
import { CheckRepository } from './check.repository';

// 후보마다 같은 테스트 (O4c 2026-12-23, docs/허브.md 5u). 후보가 다 끝나면(이벤트 task.workspace.check) 사람이 정한 명령을
// 후보의 사본마다 한 줄씩 만들어 앱에 보낸다. 앱은 하나씩 차례로 돌린다. 실패가 있으면 시작한 상태에서도 한 번.
// 잠그는 순서는 세션(advisory) → 줄. 앱에 보내는 것은 트랜잭션 밖
@Injectable()
export class CheckService extends EntityService<Check> {
  /** 다시 보낼 멈춤: 이만큼 안에 멈춘 것 */
  private static readonly STOP_AGAIN_MS = 3_600_000;
  private static readonly OLD = '이 컴퓨터의 Moida 앱이 오래돼 테스트를 돌리지 못했어요';

  constructor(
    db: Database,
    private readonly commands: CheckCommandQuery,
    private readonly links: HubLinks,
    private readonly relay: HubRelay,
  ) {
    super(db);
  }

  protected store(tx: Sql): CheckRepository {
    return new CheckRepository(tx);
  }

  /** 앞에 돌던 것은 멈추고 새로 돌린다. 사본이 없으면 멈추기만 한다. 같은 batchId는 한 번만 */
  async start(
    spaceId: string,
    ask: { batchId: string; parentId: string; workspaceIds: readonly string[] },
  ): Promise<void> {
    const { batchId, parentId, workspaceIds } = ask;
    const command = await this.commands.ofCopy(spaceId, parentId);
    const [stopped, made] = await this.transaction(async (tx) => {
      const store = this.store(tx);
      await store.lockSession(parentId);
      if (await store.hasBatch(batchId)) return [[], []];
      const now = new Date();
      const open = await store.openIn(spaceId, parentId);
      for (const check of open) {
        check.stop(now);
        await store.save(check);
      }
      const places = await store.places(spaceId, parentId, workspaceIds);
      const at = places[0];
      // 이벤트는 에이전트가 받는다: 연결을 쥔 쪽이 커밋될 때 표에서 읽어 보낸다
      const hubId = open[0]?.hubId ?? at?.hub_id;
      if (hubId && !this.links.online(hubId)) await this.relay.call(spaceId, hubId, tx);
      if (!at || !command?.test) return [open, []];
      const plan = { hubId: at.hub_id, batchId, prepare: command.prepare, test: command.test };
      const fresh = places.map((p) => Check.open(spaceId, p.id, plan, false, now));
      for (const check of fresh) await store.save(check);
      return [open, fresh];
    });
    const at = stopped[0] ?? made[0];
    if (!at || !this.links.online(at.hubId)) return;
    this.stop(at.hubId, stopped);
    await this.tell(made);
  }

  /** 앱의 check.state. 후보가 다 끝났고 실패가 있으면 시작한 상태에서도 돌린다 */
  async settled(actor: Actor, hubId: string, input: CheckStateInput): Promise<void> {
    Hub.deviceOf(actor);
    const spaceId = actor.requireSpace();
    const more = await this.transaction(async (tx) => {
      const store = this.store(tx);
      const parentId = await store.sessionOf(spaceId, input.checkId);
      if (parentId !== null) await store.lockSession(parentId);
      const check = await store.lock(spaceId, input.checkId);
      if (check.hubId !== hubId) throw new Conflict('다른 컴퓨터의 테스트예요');
      const now = new Date();
      if (!check.report(input.report, now)) return [];
      await store.save(check);
      const plan = check.over ? Check.baselineOf(await store.batch(check.batchId)) : null;
      if (plan === null || parentId === null) return [];
      const baseline = Check.open(spaceId, parentId, plan, true, now);
      await store.save(baseline);
      return [baseline];
    });
    await this.tell(more);
  }

  /** 앱이 다시 붙었을 때: 끝나지 않은 것을 다시 보낸다. 끝낸 것이면 앱이 그 결과로 답한다 */
  async resend(actor: Actor, hubId: string): Promise<void> {
    Hub.deviceOf(actor);
    const since = new Date(Date.now() - CheckService.STOP_AGAIN_MS);
    const [stopped, waiting] = await this.transaction(async (tx) => {
      const store = this.store(tx);
      return [await store.stoppedSince(hubId, since), await store.waiting(hubId)];
    });
    this.stop(hubId, stopped);
    await this.tell(waiting);
  }

  /** 앱에서 도는 것을 멈춘다. 이미 끝난 것이면 앱이 넘어간다 */
  private stop(hubId: string, checks: readonly Check[]): void {
    if (checks.length > 0)
      this.links.send(hubId, 'check.stop', { checkIds: checks.slice(0, 20).map((c) => c.id) });
  }

  /** 앱에 보낸다. 꺼져 있으면 다시 붙을 때. 테스트를 모르는 옛 앱이면 돌리지 못함으로 끝낸다 */
  private async tell(checks: readonly Check[]): Promise<void> {
    const hubId = checks[0]?.hubId;
    if (hubId === undefined || !this.links.online(hubId)) return;
    if (this.links.checks(hubId)) {
      for (const check of checks) this.links.send(hubId, 'workspace.check', check.message());
      return;
    }
    await this.transaction(async (tx) => {
      const store = this.store(tx);
      for (const { id, spaceId } of checks) {
        const check = await store.lock(spaceId, id);
        check.broken(CheckService.OLD, new Date());
        await store.save(check);
      }
    });
  }
}
