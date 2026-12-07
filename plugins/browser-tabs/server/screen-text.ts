import { Actor, Read, type ToolAnswer, type Work } from '../../../apps/server/src/plugin-api';
import type { BrowserScreenGateway } from './screen.gateway';

// Moda가 직접 보는 지금 화면 (2026-12-07, docs/브라우저.md): screen_read.
// 관리자가 콘솔에서 보고 있는 서버 브라우저의 앞 탭을 맡기지 않고 그 회차 안에서 글자로 읽는다. 누르기 · 입력 없음, 승인 없음.
// 입력 칸의 값은 읽지 않는다(innerText). 읽은 페이지는 그 일의 출처 장부에 남긴다 (답의 출처 검사)

/** 앞 탭의 주소 · 제목 · 화면 글자 (MCP, snake_case 없이 그대로) */
class ScreenTextView {
  constructor(
    private readonly url: string,
    private readonly title: string,
    private readonly text: string,
    private readonly truncated: boolean,
  ) {}
  toJSON() {
    return { url: this.url, title: this.title, text: this.text, truncated: this.truncated };
  }
}

/** MCP screen_read: 서버 브라우저의 앞 탭 글자 (에이전트). 글자는 100,000자까지 */
export class ScreenText extends Read<Record<string, never>> {
  readonly name = 'screenText';
  readonly allow = Actor.AGENT;
  private static readonly TEXT_MAX = 100_000;

  constructor(private readonly screen: BrowserScreenGateway) {
    super();
  }

  input(): Record<string, never> {
    return {};
  }

  async run(work: Work, actor: Actor): Promise<ToolAnswer> {
    actor.requireSpace();
    const page = await this.screen.text(ScreenText.TEXT_MAX);
    await work.noteSource({ kind: 'page', url: page.url, title: page.title });
    return new ScreenTextView(page.url, page.title, page.text, page.truncated);
  }
}
