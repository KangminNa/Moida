import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { type Actor, BaseService, Database, type DeskUse, DeskUses } from '../../platform';
import { HubNotices } from '../hub-notices';
import { HubLinks } from '../link/hub-links';
import { AwayPolicy } from './away.policy';
import { HubDirectQuery } from './hub-direct.query';
import type { DirectSession } from './hub-direct.view';

interface Heard {
  readonly session: DirectSession;
  /** 이 상태를 안 때 (서버의 시계) */
  readonly at: Date;
  told: boolean;
}

/** 관리자의 컴퓨터 하나. 끊겨도 마지막으로 쓴 때는 남긴다 */
interface Desk {
  actor: Actor;
  touch: DeskUse | null;
  /** 표에 적은 것 */
  saved: DeskUse | null;
  sessions: ReadonlyMap<string, Heard>;
}

// 자리를 비운 사이 답을 기다리거나 끝난 직접 연 세션을 휴대폰으로 알린다 (2026-12-31, docs/허브.md 5p-8).
// 알림 센터는 관리자의 것이라 관리자의 컴퓨터만 본다. 세션은 메모리에만 있으므로 때를 재는 것도 이 프로세스의 타이머 하나다:
// 가장 먼저 보낼 때에 깨어 모두 다시 본다. 서버가 다시 떠도 같은 상태를 두 번 알리지 않는 것은 HubNotices(표)가 지킨다.
// 관리자가 컴퓨터를 쓰는지는 표(DeskUses)에도 적는다: 다른 알림도 에이전트 프로세스가 그것을 보고 휴대폰을 미룬다 (5p-9).
@Injectable()
export class DirectAlertService extends BaseService implements OnModuleDestroy {
  /** 알림을 남기지 못했을 때 다시 해 볼 때까지 */
  private static readonly RETRY_MS = 60_000;
  /** 놓은 때가 이보다 달라졌을 때만 다시 적는다 */
  private static readonly SAME_MS = 1_000;
  private readonly log = new Logger('자리 비움 알림');
  private readonly desks = new Map<string, Desk>();
  private timer: NodeJS.Timeout | null = null;
  private holdUntil = 0;
  /** DB 일은 온 차례대로 한다: 읽음으로 돌린 뒤에 새 알림이 와야 한다 */
  private queue: Promise<void> = Promise.resolve();

  constructor(
    db: Database,
    private readonly links: HubLinks,
    private readonly query: HubDirectQuery,
  ) {
    super(db);
  }

  onModuleDestroy(): void {
    if (this.timer) clearTimeout(this.timer);
  }

  /** 앱이 세션 목록을 알렸다 (늘 전체) */
  heard(actor: Actor, hubId: string, items: readonly DirectSession[]): void {
    const desk = this.deskOf(actor, hubId);
    if (!desk) return;
    const now = new Date();
    const before = desk.sessions;
    const changed: DirectSession[] = [];
    desk.sessions = new Map(
      items.map((session) => {
        const key = `${session.tool}:${session.session}`;
        const old = before.get(key);
        if (old?.session.state === session.state && +old.session.at === +session.at)
          return [key, old];
        changed.push(session);
        // 처음 듣는 세션은 앱이 적은 때부터 센다 (서버가 다시 떴을 때). 바뀐 것은 지금: 그 컴퓨터의 시계가 어긋나도 맞는다
        const at = old ? now : new Date(Math.min(+session.at, +now));
        return [key, { session, at, told: false }];
      }),
    );
    if (changed.length > 0)
      this.enqueue(() =>
        this.transaction(async (tx) => {
          for (const s of changed) await HubNotices.moved(tx, actor.requireSpace(), hubId, s);
        }),
      );
    this.check();
  }

  /** 그 컴퓨터의 사람이 손대지 않은 초를 알렸다 */
  touched(actor: Actor, hubId: string, idleSeconds: number): void {
    const desk = this.deskOf(actor, hubId);
    if (!desk) return;
    const at = Math.max(Date.now() - idleSeconds * 1000, desk.touch?.at.getTime() ?? 0);
    desk.touch = { at: new Date(at), using: idleSeconds < HubLinks.IN_USE_S };
    this.save(hubId, desk);
    this.check();
  }

  /** 연결이 끊겼다. 쓰던 컴퓨터였으면 지금까지 쓴 것이다 */
  left(hubId: string): void {
    const desk = this.desks.get(hubId);
    if (!desk || this.links.online(hubId)) return;
    if (desk.touch?.using) desk.touch = { at: new Date(), using: false };
    this.save(hubId, desk);
    this.check();
  }

  /** 쓰는 중 · 아님이 바뀌었으면 표에 적는다 */
  private save(hubId: string, desk: Desk): void {
    const { touch, saved } = desk;
    if (!touch) return;
    const moved = Math.abs(+touch.at - (saved ? +saved.at : 0)) > DirectAlertService.SAME_MS;
    if (saved?.using === touch.using && (touch.using || !moved)) return;
    desk.saved = touch;
    this.enqueue(async () => {
      try {
        await this.transaction((tx) =>
          new DeskUses(tx).note(desk.actor.requireSpace(), hubId, touch),
        );
      } catch (error) {
        if (desk.saved === touch) desk.saved = saved;
        throw error;
      }
    });
  }

  private deskOf(actor: Actor, hubId: string): Desk | null {
    if (actor.ownerId !== null) return null;
    const desk = this.desks.get(hubId) ?? { actor, touch: null, saved: null, sessions: new Map() };
    desk.actor = actor;
    this.desks.set(hubId, desk);
    return desk;
  }

  /** 때가 된 것을 보내고, 다음에 깰 때를 잡는다 */
  private check(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const now = Date.now();
    const touches = [...this.desks.values()].flatMap((d) => d.touch ?? []);
    let next = Number.POSITIVE_INFINITY;
    for (const [hubId, desk] of this.desks) {
      if (!this.links.online(hubId)) continue;
      const ready: Heard[] = [];
      for (const heard of desk.sessions.values()) {
        const due = heard.told ? null : AwayPolicy.due(heard.session.state, heard.at, touches);
        if (due === null) continue;
        const when = Math.max(+due, this.holdUntil);
        if (when <= now) ready.push(heard);
        else next = Math.min(next, when);
      }
      if (ready.length > 0) this.tell(desk.actor, hubId, ready);
    }
    if (next === Number.POSITIVE_INFINITY) return;
    this.timer = setTimeout(() => this.check(), next - now);
    this.timer.unref();
  }

  private tell(actor: Actor, hubId: string, ready: readonly Heard[]): void {
    for (const heard of ready) heard.told = true;
    this.enqueue(async () => {
      try {
        const hub = (await this.query.hubs(actor)).find((h) => h.id === hubId);
        if (!hub || hub.owner_id !== null) return;
        await this.transaction(async (tx) => {
          // 줄을 서는 사이 사람이 답했으면 그 상태의 알림은 늦었다
          const live = this.desks.get(hubId)?.sessions;
          for (const heard of ready) {
            const { tool, session } = heard.session;
            if (live?.get(`${tool}:${session}`) === heard)
              await HubNotices.away(tx, actor.requireSpace(), hub, heard.session);
          }
        });
      } catch (error) {
        for (const heard of ready) heard.told = false;
        this.holdUntil = Date.now() + DirectAlertService.RETRY_MS;
        this.check();
        throw error;
      }
    });
  }

  private enqueue(work: () => Promise<void>): void {
    this.queue = this.queue.then(work).catch((error: Error) => {
      this.log.warn(`자리 비움을 적거나 알리지 못했어요: ${error.message}`);
    });
  }
}
