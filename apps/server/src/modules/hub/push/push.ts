import {
  type FollowPlace,
  type FollowPush,
  type FollowPushAsk,
  type FollowWork,
  TableEntity,
} from '../../platform';
import type { PushNew, PushRow } from '../hub.tables';

// 앱에 부탁한 올리기 하나 (hub.pushes, O6a 2026-12-23, docs/허브.md 5w).
//   open → pushed(올림) · held(사람이 보고 올려야 함) · refused(올리지 않음)
export class Push extends TableEntity<PushRow, PushNew> {
  /** 사람이 보고 올려야 하는 까닭: 테스트나 CI 설정을 고쳤다 · 사람이 올리지 않은 커밋이 끼어 있다 */
  private static readonly HELD = ['needs_person', 'unpushed'];

  static open(
    spaceId: string,
    at: FollowPlace,
    requestId: string,
    ask: FollowPushAsk & FollowWork,
    now: Date,
  ): Push {
    return new Push(
      {
        id: Push.newId(),
        space_id: spaceId,
        hub_id: at.hubId,
        request_id: requestId,
        dir: at.dir,
        repo: ask.repo,
        branch: ask.branch,
        from_sha: ask.from,
        start_sha: ask.start,
        to_sha: ask.to,
        state: 'open',
        created_at: now,
        updated_at: now,
      },
      true,
    );
  }

  static restore(row: PushRow): Push {
    return new Push(row);
  }

  get waiting(): boolean {
    return (this.row.state ?? 'open') === 'open';
  }

  get hubId(): string {
    return this.row.hub_id;
  }

  get dir(): string {
    return this.row.dir;
  }

  /** 앱에 보낼 것. 회차의 커밋을 적기 전에 남긴 부탁이면 null */
  get ask(): (FollowPushAsk & FollowWork) | null {
    const { branch, from_sha: from, repo, start_sha: start, to_sha: to } = this.row;
    return start && to ? { branch, from, repo, start, to } : null;
  }

  get state(): FollowPush {
    const { state = 'open', head = null, reason = null } = this.row;
    return { state, head, reason };
  }

  pushed(head: string, now: Date): void {
    this.settle('pushed', now);
    this.put('head', head);
  }

  refused(reason: string, now: Date): void {
    this.settle(Push.HELD.includes(reason) ? 'held' : 'refused', now);
    this.put('reason', reason.slice(0, 40));
  }

  private settle(state: 'pushed' | 'held' | 'refused', now: Date): void {
    this.put('state', state);
    this.put('updated_at', now);
  }
}
