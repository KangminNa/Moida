import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Database, DomainError, type Sql } from '../../platform';
import { RegistryCopyRepository } from './registry-copy.repository';
import { RegistryServer } from './registry-server.policy';
import { RegistrySync } from './registry-sync';
import { ToolRegistryGateway } from './tool-registry.gateway';

// 공식 MCP 레지스트리의 사본 받기 (docs/MCP.md 13장). 바깥 호출 패턴: 한 쪽마다 트랜잭션 밖에서 받고 짧게 적는다.
// 에이전트 안에서 하나만 돈다 (OutboxWorker.runDue)
@Injectable()
export class RegistryCopyService extends BaseService {
  /** 한 차례에 이어 받는 쪽 수. 남은 것은 바로 다음 차례에 */
  private static readonly PAGES = 20;

  constructor(
    db: Database,
    private readonly registry: ToolRegistryGateway,
  ) {
    super(db);
  }

  /** 때가 됐으면 받는다. 다음에 볼 때를 돌려준다 */
  async pull(actor: Actor, now: Date): Promise<Date> {
    actor.assertOwnerOrSystem();
    let at = await this.transaction((tx) => this.open(tx, now));
    for (let i = 0; i < RegistryCopyService.PAGES && at.ready; i++) at = await this.step(at, now);
    return at.nextAt;
  }

  private async open(tx: Sql, now: Date): Promise<Turn> {
    const store = new RegistryCopyRepository(tx);
    const sync = (await store.lockSync()) ?? RegistrySync.first(now);
    const due = !sync.isNew && sync.nextAt.getTime() <= now.getTime();
    if (due) sync.begin(now);
    await store.save(sync);
    return new Turn(sync, due);
  }

  private async step(at: Turn, now: Date): Promise<Turn> {
    const page = await this.registry.page(at.cursor, at.since).then(
      (body) => RegistryServer.page(body),
      (error: unknown) => {
        if (error instanceof DomainError) return error;
        throw error;
      },
    );
    return this.transaction(async (tx) => {
      const store = new RegistryCopyRepository(tx);
      const sync = (await store.lockSync()) ?? RegistrySync.first(now);
      const started = sync.startedAt;
      if (page instanceof DomainError || started === null) {
        if (page instanceof DomainError) sync.fail(page.message, now);
        await store.save(sync);
        return new Turn(sync, false);
      }
      await store.apply(page.servers, started);
      // 같은 쪽을 가리키면 끝없이 돈다: 마친 것으로 본다
      const next = page.next === sync.cursor ? null : page.next;
      if (sync.turn(next)) await store.sweep(started);
      await store.save(sync);
      return new Turn(sync, next !== null);
    });
  }
}

/** 받는 차례의 지금 자리 */
class Turn {
  readonly nextAt: Date;
  readonly cursor: string | null;
  readonly since: Date | null;

  constructor(
    sync: RegistrySync,
    /** 이어 받을 쪽이 있다 */
    readonly ready: boolean,
  ) {
    this.nextAt = sync.nextAt;
    this.cursor = sync.cursor;
    this.since = sync.since;
  }
}
