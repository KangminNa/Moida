import { RuleViolation } from '../../platform';

// 템플릿의 기계 검사 규칙 (W4a, docs/작업장.md 15.1). AI 없이 서버가 글(md)을 본다:
//   banned 금지 표현(대소문자 무시) · minChars / maxChars 글 길이(공백 빼고) · headingMax 가장 깊은 제목 단계(# 수).
// 지키지 않아도 막지 않는다: 결과(issues)를 버전 옆에 보이고 판단은 사람이 한다
export class TemplateRules {
  static readonly BANNED_MAX = 100;
  static readonly WORD_MAX = 50;
  private static readonly CHARS_MAX = 200_000;

  private constructor(
    readonly banned: readonly string[],
    readonly minChars: number | null,
    readonly maxChars: number | null,
    readonly headingMax: number | null,
  ) {}

  /** 저장된 규칙 (모양은 저장할 때 of가 봤다) */
  static restore(raw: unknown): TemplateRules {
    const r = (raw ?? {}) as Record<string, unknown>;
    const num = (v: unknown) => (typeof v === 'number' ? v : null);
    return new TemplateRules(
      Array.isArray(r.banned) ? r.banned.map(String) : [],
      num(r.minChars),
      num(r.maxChars),
      num(r.headingMax),
    );
  }

  /** 사람 · AI가 보낸 규칙의 뜻 검사. 같은 금지 표현은 하나로 */
  static of(input: unknown): TemplateRules {
    if (
      input !== null &&
      input !== undefined &&
      (typeof input !== 'object' || Array.isArray(input))
    )
      throw new RuleViolation('규칙은 객체예요').because('rules_unknown');
    const raw = (input ?? {}) as Readonly<Record<string, unknown>>;
    const known = ['banned', 'minChars', 'maxChars', 'headingMax'];
    const unknown = Object.keys(raw).filter((k) => !known.includes(k));
    if (unknown.length > 0)
      throw new RuleViolation(`모르는 규칙이에요: ${unknown.join(', ')}`).because('rules_unknown');
    const banned = raw.banned ?? [];
    if (!Array.isArray(banned) || banned.length > TemplateRules.BANNED_MAX)
      throw new RuleViolation(
        `금지 표현은 ${TemplateRules.BANNED_MAX}개까지 글 목록이에요`,
      ).because('rules_banned');
    const words = [...new Set(banned.map((w) => String(w).trim()).filter((w) => w !== ''))];
    if (words.some((w) => w.length > TemplateRules.WORD_MAX))
      throw new RuleViolation(`금지 표현은 하나에 ${TemplateRules.WORD_MAX}자까지예요`).because(
        'rules_banned',
      );
    const int = (name: string, min: number, max: number): number | null => {
      const v = raw[name];
      if (v === undefined || v === null) return null;
      if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max)
        throw new RuleViolation(`${name}는 ${min}~${max} 정수예요`).because('rules_range');
      return v;
    };
    const minChars = int('minChars', 1, TemplateRules.CHARS_MAX);
    const maxChars = int('maxChars', 1, TemplateRules.CHARS_MAX);
    if (minChars !== null && maxChars !== null && minChars > maxChars)
      throw new RuleViolation('minChars가 maxChars보다 커요').because('rules_range');
    return new TemplateRules(words, minChars, maxChars, int('headingMax', 1, 6));
  }

  /** 글 하나의 검사 결과 (없으면 빈 목록) */
  check(body: string): { code: string; message: string }[] {
    const issues: { code: string; message: string }[] = [];
    const lower = body.toLowerCase();
    for (const word of this.banned)
      if (lower.includes(word.toLowerCase()))
        issues.push({ code: 'banned', message: `금지 표현 "${word}"` });
    const chars = body.replace(/\s+/g, '').length;
    if (this.minChars !== null && chars < this.minChars)
      issues.push({ code: 'too_short', message: `${chars}자 (${this.minChars}자 이상)` });
    if (this.maxChars !== null && chars > this.maxChars)
      issues.push({ code: 'too_long', message: `${chars}자 (${this.maxChars}자 이하)` });
    if (this.headingMax !== null) {
      const deepest = Math.max(
        0,
        ...[...body.matchAll(/^(#{1,6})\s/gm)].map((m) => m[1]?.length ?? 0),
      );
      if (deepest > this.headingMax)
        issues.push({
          code: 'heading_deep',
          message: `제목 ${deepest}단계 (${this.headingMax}단계까지)`,
        });
    }
    return issues.slice(0, 50);
  }

  toJSON() {
    return {
      ...(this.banned.length > 0 ? { banned: this.banned } : {}),
      ...(this.minChars !== null ? { minChars: this.minChars } : {}),
      ...(this.maxChars !== null ? { maxChars: this.maxChars } : {}),
      ...(this.headingMax !== null ? { headingMax: this.headingMax } : {}),
    };
  }
}
