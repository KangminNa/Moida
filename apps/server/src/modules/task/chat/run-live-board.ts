import { Injectable } from '@nestjs/common';
import type { RunLivePlace } from './run-live.query';
import type { RunLiveRow } from './run-live.view';

/** 판에 놓인 일 하나: 어느 공간 · 대화의 것인지와 지금 모습 */
type Kept = { spaceId: string; chatId: string; row: RunLiveRow };

// 실시간 보기 판 (2026-12-10). 러너가 run_live로 보낸 쓰는 중인 답 · 생각 · 하는 일을 이 서버 프로세스의 메모리에만 둔다.
// DB에 쓰지 않는다: 지나가는 모습이고 남는 것은 회차의 답 · 실행 기록이다. 서버가 다시 뜨면 비고, 러너의 다음 보냄이 채운다.
// 판은 일마다 마지막 모습 하나만 갖는다(보낼 때마다 통째로). 받는 쪽(대화의 SSE)은 대화마다 바뀐 판을 기다린다.
// 오래 소식이 없는 일(STALE_MS)은 읽을 때 뺀다: 끝난 일은 러너가 더 보내지 않는다.
@Injectable()
export class RunLiveBoard {
  /** 이만큼 새 모습이 없으면 끝난 일로 보고 뺀다 */
  static readonly STALE_MS = 90_000;
  /** 판에 둘 수 있는 일의 수. 넘으면 가장 오래된 것부터 뺀다 (메모리 상한) */
  static readonly MAX = 500;

  private readonly kept = new Map<string, Kept>();
  /** 대화(공간:대화)마다 바뀐 판을 기다리는 쪽 */
  private readonly waiters = new Map<string, Set<() => void>>();

  /** 일의 지금 모습을 놓는다. 앞 모습과 같으면 false (알리지 않는다) */
  put(
    place: RunLivePlace,
    taskId: string,
    next: Pick<RunLiveRow, 'text' | 'thinking' | 'doing'>,
    now: Date,
  ): boolean {
    const before = this.kept.get(taskId)?.row;
    if (
      before &&
      before.text === next.text &&
      before.thinking === next.thinking &&
      before.doing === next.doing
    ) {
      before.at = now;
      return false;
    }
    this.kept.delete(taskId);
    this.kept.set(taskId, {
      spaceId: place.space_id,
      chatId: place.chat_id,
      row: { id: taskId, agent_id: place.agent_id, name: place.name, ...next, at: now },
    });
    while (this.kept.size > RunLiveBoard.MAX) {
      const oldest = this.kept.keys().next().value;
      if (oldest === undefined) break;
      this.kept.delete(oldest);
    }
    this.wake(place.space_id, place.chat_id);
    return true;
  }

  /** 대화에서 지금 도는 일들의 모습 (오래된 것은 빼고) */
  of(spaceId: string, chatId: string, now: Date): RunLiveRow[] {
    const rows: RunLiveRow[] = [];
    for (const [taskId, kept] of this.kept) {
      if (now.getTime() - kept.row.at.getTime() > RunLiveBoard.STALE_MS) {
        this.kept.delete(taskId);
        continue;
      }
      if (kept.spaceId === spaceId && kept.chatId === chatId) rows.push(kept.row);
    }
    return rows;
  }

  /** 대화의 판이 바뀔 때까지 기다린다. 시간이 다 되거나 끊기면 그냥 돌아온다 */
  changed(spaceId: string, chatId: string, signal: AbortSignal, ms: number): Promise<void> {
    const key = `${spaceId}:${chatId}`;
    return new Promise((resolve) => {
      const set = this.waiters.get(key) ?? new Set();
      this.waiters.set(key, set);
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', done);
        set.delete(done);
        if (set.size === 0 && this.waiters.get(key) === set) this.waiters.delete(key);
        resolve();
      };
      const timer = setTimeout(done, ms);
      signal.addEventListener('abort', done, { once: true });
      set.add(done);
    });
  }

  private wake(spaceId: string, chatId: string): void {
    for (const done of [...(this.waiters.get(`${spaceId}:${chatId}`) ?? [])]) done();
  }
}
