import { Injectable, Logger } from '@nestjs/common';
import { type Actor, Database, DomainError, EntityService, type Sql } from '../../platform';
import { CodeLink } from '../code/code-link';
import { Hub } from '../computer/hub';
import { HubLinks } from '../link/hub-links';
import type { Push } from './push';
import { PushRepository } from './push.repository';

// 고친 커밋 올리기 (O6a 2026-12-23, docs/허브.md 5w). 표에서 기다리는 것을 연결된 앱에 보내고 결과를 적는다.
// 멈춰 둔 컴퓨터 · 일하는 중인 폴더 · 답이 없는 앱이면 그대로 두고 다음에 깨울 때 다시 한다
@Injectable()
export class PushService extends EntityService<Push> {
  private static readonly WAIT_MS = 120_000;
  /** 지금은 못 해도 나중에 될 수 있는 까닭 */
  private static readonly LATER = ['offline', 'paused', 'no_answer', 'checking', 'moda_working'];
  private readonly log = new Logger('올리기');
  private readonly going = new Set<string>();

  constructor(
    db: Database,
    private readonly code: CodeLink,
    private readonly links: HubLinks,
  ) {
    super(db);
  }

  protected store(tx: Sql): PushRepository {
    return new PushRepository(tx);
  }

  /** 올리기는 오래 걸려 기다리지 않는다: 기다리면 앱의 답을 받는 줄이 막힌다 */
  async resend(app: Actor, hubId: string): Promise<void> {
    Hub.deviceOf(app);
    for (const push of await this.store(this.db.sql).open(hubId)) {
      if (this.going.has(push.id)) continue;
      this.going.add(push.id);
      this.send(app, push)
        .catch((error: Error) => this.log.warn(`올리지 못했어요: ${error.message}`))
        .finally(() => this.going.delete(push.id));
    }
  }

  private async send(app: Actor, push: Push): Promise<void> {
    const done = await this.ask(app, push);
    if (done === null) return;
    await this.transaction(async (tx) => {
      const store = this.store(tx);
      const now = await store.lock(app.requireSpace(), push.id);
      if (!now.waiting) return;
      if ('head' in done) now.pushed(done.head, new Date());
      else now.refused(done.reason, new Date());
      await store.save(now);
    });
  }

  /** 앱의 답. 나중에 다시 해 볼 것이면 null */
  private async ask(app: Actor, push: Push): Promise<{ head: string } | { reason: string } | null> {
    if (!this.links.follows(push.hubId)) return { reason: 'old_app' };
    try {
      await this.code.assertIdle(app, push.hubId, push.dir);
      const { hubId, dir, ask } = push;
      const { ship } = await this.code.followPush(app, hubId, dir, ask, PushService.WAIT_MS);
      return ship.head ? { head: ship.head } : { reason: 'failed' };
    } catch (error) {
      if (!(error instanceof DomainError)) throw error;
      const reason = error.why ?? 'failed';
      return PushService.LATER.includes(reason) ? null : { reason };
    }
  }
}
