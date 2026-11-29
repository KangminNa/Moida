import { Readable } from 'node:stream';
import type { ToolAnswer } from './base-tool';

// 동작이 돌려주는 흘려보내기 (플러그인 API 0.18, 2026-11-29 "서버 브라우저 반응이 너무 느린데"): REST 입구가
// SSE(text/event-stream) 하나로 열어 두고, 동작이 내는 사건을 생기는 대로 보낸다. 묻고 답하는 왕복(긴 물음)이 없다.
// 받는 쪽이 앞의 사건을 가져갔을 때만 다음 사건을 묻는다(next): 느린 쪽에는 쌓아 두지 않고, 그사이 생긴 것 가운데
// 마지막 것만 보낼 수 있다 (서버 브라우저 화면: 밀린 그림은 버리고 지금 그림만).
// 응답에 Cache-Control: no-store, no-transform을 붙인다 (없으면 Next의 압축이 모아 두었다가 끝날 때 보낸다, API설계 6장).
// MCP 도구로는 열지 않는다 (toJSON이 거절한다).

/** 흘려보낼 사건 하나: 이름과 JSON 데이터 */
export type StreamEvent = { event: string; data: object };

export abstract class EventStream implements ToolAnswer {
  /** 사건이 없는 동안 연결 유지 주석을 보내는 간격 (앞단 프록시가 끊지 않게) */
  static readonly KEEP_ALIVE_MS = 25_000;

  /**
   * 다음 사건. 보낼 것이 생길 때까지 기다려도 된다 (그동안 연결 유지는 여기서 한다). null이면 끝.
   * signal은 받는 쪽이 끊으면 abort된다. 던지면 problem 사건(그 글)을 보내고 끝낸다
   */
  protected abstract next(signal: AbortSignal): Promise<StreamEvent | null>;

  toJSON(): object {
    throw new Error('흘려보내기는 REST(SSE)로만 열어요');
  }

  /** SSE 글자를 내는 읽기 흐름. 끊기면(destroy) next의 signal을 abort한다 */
  readable(keepAliveMs = EventStream.KEEP_ALIVE_MS): Readable {
    const stop = new AbortController();
    // 받는 쪽이 더 받을 수 있는가. 아니면 read()가 불릴 때(앞의 것을 다 가져감)까지 기다린다
    let wanted = false;
    let wake: (() => void) | null = null;
    const out = new Readable({
      // 작게: 앞의 사건을 받는 쪽이 가져가기 전에는 다음 사건을 만들지 않는다
      highWaterMark: 1,
      read() {
        wanted = true;
        wake?.();
      },
      destroy(error, done) {
        stop.abort();
        wake?.();
        done(error);
      },
    });
    const ready = () =>
      wanted || stop.signal.aborted
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            wake = () => {
              wake = null;
              resolve();
            };
          });
    // 앞의 것이 받는 쪽에 쌓였으면(멈춤) 바로 넘겨도 아직 받을 수 없다
    const send = (text: string | null) => {
      wanted = out.push(text) && out.readableFlowing !== false;
    };
    const run = async () => {
      send(': 연결됨\n\n');
      for (;;) {
        await ready();
        if (stop.signal.aborted) return;
        const timer = setInterval(() => out.push(': 연결 유지\n\n'), keepAliveMs);
        try {
          const event = await this.next(stop.signal);
          if (stop.signal.aborted) return;
          send(event ? EventStream.text(event) : null);
          if (!event) return;
        } finally {
          clearInterval(timer);
        }
      }
    };
    run().catch((error: unknown) => {
      if (stop.signal.aborted) return;
      const message = error instanceof Error ? error.message : '흘려보내기가 멈췄어요';
      out.push(EventStream.text({ event: 'problem', data: { message } }));
      out.push(null);
    });
    return out;
  }

  /** 사건 하나의 SSE 글자. 데이터는 한 줄 JSON이라 줄바꿈이 끼지 않는다 */
  private static text(event: StreamEvent): string {
    return `event: ${event.event}\ndata: ${JSON.stringify(event.data)}\n\n`;
  }
}
