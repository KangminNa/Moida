import { createHmac, randomBytes } from 'node:crypto';
import { leakSpans, type Span } from './leak-rules';
import { ownSpans } from './own-rules';

/**
 * 글에 섞인 비밀값을 이름표 `[비밀 3f2a]`로 바꾼다. 같은 값은 같은 이름표라 AI가 값은 몰라도 둘이 같은지는 안다.
 * 이름표는 열쇠로 만든다: 열쇠 없이는 흔한 비밀번호를 하나씩 넣어 보며 값을 맞힐 수 없다.
 * 규칙에 없는 모양은 찾지 못한다. 비밀 파일을 읽지 않는 것이 먼저다
 */
export class SecretScrubber {
  private static readonly MARK = /\[비밀 [0-9a-f]{4}\]/;
  /** 이보다 짧은 값은 찾은 자리만 가린다: 흔한 낱말을 글 전체에서 지우지 않게 */
  private static readonly SPREAD_MIN = 8;
  private readonly known: readonly string[];

  constructor(
    private readonly key: string | Buffer = randomBytes(32),
    /** 이미 아는 비밀값 (환경 변수의 토큰 등). 모양을 보지 않고 가린다 */
    known: readonly string[] = [],
  ) {
    this.known = known.filter((v) => v.length >= SecretScrubber.SPREAD_MIN);
  }

  /** 이름표가 든 글인가. 이런 글을 파일에 쓰면 원래 있던 비밀값이 지워진다 */
  static marked(text: string): boolean {
    return SecretScrubber.MARK.test(text);
  }

  scrub(text: string): string {
    const spans = this.spans(text);
    if (spans.length === 0) return text;
    let out = '';
    let at = 0;
    for (const [start, end] of spans) {
      out += text.slice(at, start) + this.mark(text.slice(start, end));
      at = end;
    }
    return out + text.slice(at);
  }

  /** 겹치는 자리는 하나로 합친다. 한 번 찾은 값은 글의 다른 자리에서도 가린다 */
  private spans(text: string): Span[] {
    const spans: Span[] = [...leakSpans(text), ...ownSpans(text)];
    const values = new Set([...this.known, ...spans.map((s) => text.slice(...s))]);
    for (const value of values) {
      if (value.length < SecretScrubber.SPREAD_MIN) continue;
      for (let i = text.indexOf(value); i !== -1; i = text.indexOf(value, i + value.length))
        spans.push([i, i + value.length]);
    }
    const merged: [number, number][] = [];
    for (const [start, end] of spans.sort((a, b) => a[0] - b[0] || b[1] - a[1])) {
      const last = merged.at(-1);
      if (last && start < last[1]) last[1] = Math.max(last[1], end);
      else merged.push([start, end]);
    }
    return merged;
  }

  private mark(value: string): string {
    return `[비밀 ${createHmac('sha256', this.key).update(value).digest('hex').slice(0, 4)}]`;
  }
}
