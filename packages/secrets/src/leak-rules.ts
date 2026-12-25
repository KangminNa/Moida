import source from './gitleaks.json';

/** 글에서 찾은 비밀값의 자리 [시작, 끝) */
export type Span = readonly [number, number];

interface AllowSource {
  target: string;
  regexes: string[][];
  stopwords: string[];
}

const compile = ([pattern = '', flags = '']: readonly string[], more = '') =>
  new RegExp(pattern, flags + more);

/** 비밀값이 아닌 것으로 보는 예외 (gitleaks의 allowlist): 예시 값 · 변수 이름 · 흔한 낱말 */
class Allow {
  private readonly regexes: readonly RegExp[];
  private readonly stopwords: readonly string[];
  private readonly target: string;

  constructor(raw: AllowSource) {
    this.target = raw.target;
    this.regexes = raw.regexes.map((r) => compile(r));
    this.stopwords = raw.stopwords.map((w) => w.toLowerCase());
  }

  passes(secret: string, match: string, line: () => string): boolean {
    const lower = secret.toLowerCase();
    if (this.stopwords.some((w) => lower.includes(w))) return true;
    if (this.regexes.length === 0) return false;
    const seen = this.target === 'match' ? match : this.target === 'line' ? line() : secret;
    return this.regexes.some((r) => r.test(seen));
  }
}

/** gitleaks의 규칙 하나 */
class LeakRule {
  private readonly regex: RegExp;
  private readonly allows: readonly Allow[];

  constructor(
    private readonly raw: (typeof source.rules)[number],
    common: Allow,
  ) {
    this.regex = compile(raw.regex, 'dg');
    this.allows = [common, ...raw.allow.map((a) => new Allow(a))];
  }

  /** 낱말이 하나도 없는 글은 정규식을 돌리지 않는다 */
  near(lower: string): boolean {
    return this.raw.keywords.length === 0 || this.raw.keywords.some((k) => lower.includes(k));
  }

  *spans(text: string): Generator<Span> {
    for (const found of text.matchAll(this.regex)) {
      const at = this.raw.group || found.findIndex((g, i) => i > 0 && g);
      const span = found.indices?.[at > 0 ? at : 0];
      if (!span || span[0] === span[1]) continue;
      const secret = text.slice(...span);
      if (LeakRule.entropy(secret) < this.raw.entropy) continue;
      const line = () => {
        const start = text.lastIndexOf('\n', found.index) + 1;
        const end = text.indexOf('\n', found.index + found[0].length);
        return text.slice(start, end === -1 ? undefined : end);
      };
      if (!this.allows.some((a) => a.passes(secret, found[0], line))) yield span;
    }
  }

  /** 글자가 얼마나 뒤섞였나 (섀넌 엔트로피). 낱말은 낮고 무작위 값은 높다 */
  private static entropy(text: string): number {
    const counts = new Map<string, number>();
    for (const c of text) counts.set(c, (counts.get(c) ?? 0) + 1);
    let sum = 0;
    for (const n of counts.values()) sum -= (n / text.length) * Math.log2(n / text.length);
    return sum;
  }
}

/** gitleaks의 규칙 모음 (gitleaks.json, 고치는 법은 gitleaks/convert.py) */
const COMMON = new Allow(source.allow);
const RULES = source.rules.map((r) => new LeakRule(r, COMMON));

export function* leakSpans(text: string): Generator<Span> {
  const lower = text.toLowerCase();
  for (const rule of RULES) if (rule.near(lower)) yield* rule.spans(text);
}
