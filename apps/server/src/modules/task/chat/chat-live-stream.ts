import { EventStream, type StreamEvent } from '../../platform';
import { ChatLiveView } from './run-live.view';
import type { RunLiveBoard } from './run-live-board';

// 대화의 실시간 보기 흘려보내기 (GET api/chats/:id/live, 2026-12-10): 처음에 지금 판을 보내고, 그 뒤로는 판이 바뀔 때마다
// 대화에서 도는 일 전체의 모습을 보낸다(늘 통째로). 판이 바뀌지 않으면 보내지 않는다 (연결 유지는 EventStream이 한다).
// 받는 쪽이 느리면 그사이 바뀐 것 가운데 마지막 모습만 간다 (EventStream이 앞의 것을 가져간 뒤에 next를 부른다).
export class ChatLiveStream extends EventStream {
  /** 바뀐 것이 없을 때 판을 다시 보는 간격 (오래된 일이 빠진 것을 알리려고) */
  private static readonly RECHECK_MS = 30_000;

  private last: string | null = null;

  constructor(
    private readonly board: RunLiveBoard,
    private readonly spaceId: string,
    private readonly chatId: string,
  ) {
    super();
  }

  protected async next(signal: AbortSignal): Promise<StreamEvent | null> {
    for (;;) {
      if (signal.aborted) return null;
      const data = new ChatLiveView(this.board.of(this.spaceId, this.chatId, new Date())).toJSON();
      const text = JSON.stringify(data.tasks.map(({ at: _, ...rest }) => rest));
      if (text !== this.last) {
        this.last = text;
        return { event: 'live', data };
      }
      await this.board.changed(this.spaceId, this.chatId, signal, ChatLiveStream.RECHECK_MS);
    }
  }
}
