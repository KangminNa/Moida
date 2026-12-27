import type { KnownRule } from './session-rule.query';
import type { PersonWord } from './session-rule-words.query';

/** 빠른 모델에게 줄 글: 있던 규칙과 사람이 한 말 (틀 session-rules, prompts-rules.md) */
// biome-ignore lint/complexity/noStaticOnlyClass: 글의 모양 한 곳
export class SessionRuleAskPolicy {
  private static readonly SAY = 600;
  private static readonly BEFORE = 160;
  private static readonly ROOM = 24_000;

  /** 자리에 들어간 마지막 회차까지. 남은 회차는 다음에 이어 읽는다. 사람이 한 말이 없으면 null */
  static of(
    words: readonly PersonWord[],
    known: readonly KnownRule[],
  ): { text: string; toN: number } | null {
    const p = SessionRuleAskPolicy;
    const lines: string[] = [];
    let left = p.ROOM;
    let toN = 0;
    for (const w of words) {
      const line = `${w.n} | ${p.cut(w.before ?? '', p.BEFORE)} | ${p.cut(w.text, p.SAY)}`;
      if (line.length > left) break;
      left -= line.length;
      lines.push(line);
      toN = w.n;
    }
    if (lines.length === 0) return null;
    const rules = known.map(
      (r, i) => `r${i + 1} | ${r.place === null ? '나에게' : '저장소'} | ${r.rule}`,
    );
    return {
      text: `있던 규칙:\n${rules.join('\n') || '(없음)'}\n\n세션:\n${lines.join('\n')}`,
      toN,
    };
  }

  private static cut(text: string, max: number): string {
    const one = text.replace(/[\s|]+/g, ' ').trim();
    return one.length > max ? `${one.slice(0, max)}…` : one;
  }
}
