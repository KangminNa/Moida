import { ClaudeTalk } from '../claude-talk';
import type { DeskClient } from '../desktop/desk-client';
import { ClaudeEyes } from '../desktop/desk-eyes';
import type { DeskWindowFull } from '../desktop/desk-overview';
import { type ChatPage, readChat } from './chat-lines';

// 지켜보는 창 하나를 찍어 옮겨 적는다 (V5b). 사진은 이 컴퓨터의 빠른 모델에게만 가고 Moida 서버로 가지 않는다.
// 넓은 창은 줄이지 않고 아래쪽을 나눠 찍는다: 줄이면 글자를 잘못 읽는다

/** 모델이 줄이지 않고 보는 크기 */
const AREA = 1_100_000;
const LONG = 1500;
const TILE = { w: 1300, h: 850, over: 80, max: 3 } as const;
const BYTES = 400_000;
const ASK_MS = 60_000;

/** 사진들 → 답 글. 답하지 못했으면 null */
export type ChatEyes = (photos: readonly string[], signal: AbortSignal) => Promise<string | null>;

export class ChatReader {
  constructor(
    private readonly desk: DeskClient,
    private readonly eyes: ChatEyes,
  ) {}

  /** 읽지 못했으면 null */
  async read(w: DeskWindowFull, signal: AbortSignal): Promise<ChatPage | null> {
    const photos: string[] = [];
    for (const args of ChatReader.shots(w.rect)) {
      const shot = (await this.desk.call(
        'shot',
        { window: w.window, max: BYTES, ...args },
        signal,
      )) as { image?: unknown };
      if (typeof shot.image !== 'string') return null;
      photos.push(shot.image);
    }
    const limit = AbortSignal.any([signal, AbortSignal.timeout(ASK_MS)]);
    const said = await this.eyes(photos, limit);
    signal.throwIfAborted();
    return said === null ? null : readChat(said);
  }

  /** 작은 창은 그대로 한 장, 큰 창은 전체 한 장과 아래쪽을 나눈 것들 (왼쪽, 위, 오른쪽, 아래. 0~1) */
  static shots(rect: DeskWindowFull['rect']): Record<string, unknown>[] {
    const { w, h } = rect ?? { w: 0, h: 0 };
    if (w * h <= AREA && Math.max(w, h) <= LONG) return [{}];
    const n = Math.min(TILE.max, Math.max(1, Math.ceil((w - TILE.over) / (TILE.w - TILE.over))));
    const wide = Math.min(1, TILE.w / w);
    const top = Math.max(0, 1 - TILE.h / h);
    const tiles = Array.from({ length: n }, (_, i) => {
      const left = n === 1 ? 0 : ((1 - wide) * i) / (n - 1);
      return { crop: [left, top, n === 1 ? 1 : Math.min(1, left + wide), 1], area: AREA };
    });
    return [{ area: AREA }, ...tiles];
  }

  /** 이 컴퓨터의 claude. 물을 때마다 새로 연다: 앞의 사진을 쌓아 두지 않는다 */
  static claude(
    model: string,
    command = 'claude',
    env: () => NodeJS.ProcessEnv = () => ({}),
  ): ChatEyes {
    return async (photos, signal) => {
      const talk = new ClaudeTalk(
        model,
        ClaudeTalk.prompt('watch-prompt.md', 'prompts-hub-watch.md', 'hub-watch'),
        { command, args: ['--effort', 'low'], env: env() },
      );
      try {
        const content = photos.flatMap((jpeg, i) => [
          { type: 'text', text: i === 0 ? '창 전체' : `크게 본 부분 ${i}` },
          ClaudeEyes.image(jpeg),
        ]);
        return await talk.ask(content, signal);
      } finally {
        talk.close();
      }
    };
  }
}
