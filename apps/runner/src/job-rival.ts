import { ChatTurn } from './chat-turn';
import type { Json } from './json';
import type { PromptPack } from './prompt-pack';

/** 같은 일을 맡은 후보 하나 (O4b 2026-12-23, docs/허브.md 5t, payload.rival): 다른 후보를 보지 않고 혼자 끝까지 하고 테스트 결과를 한 줄로 알린다 */
export class JobRival {
  constructor(
    readonly count: number,
    private readonly lines: readonly (readonly [string, string])[],
  ) {}

  static from(payload: Json): JobRival | null {
    const rival = payload.child('rival');
    const count = rival.number('count');
    return count > 0 ? new JobRival(count, ChatTurn.linesOf(rival)) : null;
  }

  /** 지시문 단락 (틀 rival) */
  part(prompts: PromptPack): string {
    const history = ChatTurn.spoken(this.lines, prompts);
    return prompts.fill('rival', { count: String(this.count), history });
  }
}
