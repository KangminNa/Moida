import { TableEntity } from '../../platform';
import type { ReplyWatchNew, ReplyWatchRow, ReplyWatchState } from '../hub.tables';

/** 앱이 알린 모습 (watch.state) */
export interface WatchReport {
  readonly state: ReplyWatchState;
  readonly reason: string | null;
  readonly turn: number;
  readonly replies: number;
}

/** 지켜보기를 연 자리 */
interface WatchStart {
  readonly id: string;
  readonly hubId: string;
  readonly chatId: string;
  readonly taskId: string;
  readonly app: string;
  readonly partner: string;
  readonly max: number;
  readonly until: Date;
}

// 답장을 기다리는 대화창 하나 (hub.reply_watches, V5b 2026-12-24, docs/허브.md 5z-3장). 원본은 앱이다.
//   watching ⇄ paused → heard(상대의 새 말, Moda를 깨움) → drafted(사람이 누르기를 기다림) → sending → watching, 어디서든 stopped
export class ReplyWatch extends TableEntity<ReplyWatchRow, ReplyWatchNew> {
  static readonly APP_CLOSED = 'app_closed';
  static readonly PERSON = 'person';
  static readonly GONE = 'gone';

  static open(spaceId: string, start: WatchStart, now: Date): ReplyWatch {
    return new ReplyWatch(
      {
        id: start.id,
        space_id: spaceId,
        hub_id: start.hubId,
        chat_id: start.chatId,
        task_id: start.taskId,
        app: start.app,
        partner: start.partner,
        state: 'watching',
        turn: 0,
        replies: 0,
        replies_max: start.max,
        until: start.until,
        created_at: now,
        updated_at: now,
      },
      true,
    );
  }

  static restore(row: ReplyWatchRow): ReplyWatch {
    return new ReplyWatch(row);
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get hubId(): string {
    return this.row.hub_id;
  }

  get chatId(): string {
    return this.row.chat_id;
  }

  get partner(): string {
    return this.row.partner;
  }

  get app(): string {
    return this.row.app;
  }

  get turn(): number {
    return this.row.turn ?? 0;
  }

  get stopped(): boolean {
    return this.row.state === 'stopped';
  }

  /** 사람이 앱에서 누르기를 기다리는가 */
  get asking(): boolean {
    return this.row.state === 'drafted';
  }

  /** 상대의 새 말이 와서 Moda의 차례인가 */
  get heard(): boolean {
    return this.row.state === 'heard' && this.turn > 0;
  }

  /** 앱의 보고. 이미 끝난 것은 되살리지 않는다 */
  report(r: WatchReport, now: Date): void {
    if (this.stopped) return;
    this.put('state', r.state);
    this.put('reason', r.reason);
    this.put('turn', Math.max(this.turn, r.turn));
    this.put('replies', r.replies);
    this.put('updated_at', now);
  }

  /** 깨운 회차의 일이 이 대화를 맡는다 */
  handTo(taskId: string): void {
    this.put('task_id', taskId);
  }

  stop(reason: string, now: Date): void {
    if (this.stopped) return;
    this.put('state', 'stopped');
    this.put('reason', reason);
    this.put('updated_at', now);
  }
}
