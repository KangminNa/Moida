import { RuleViolation } from '../../platform';
import type { RuleKind } from '../search.tables';

/** 날짜 표현이 가리키는 기간 (QueryReading이 Asia/Seoul 오늘로 날짜를 정한다) */
export type WhenSpan = (typeof RuleValues.SPANS)[number];

// 규칙의 값 모양 (docs/검색.md 6.1 · 13.2). 종류마다 받는 칸이 다르다. 상태 없음
//   synonym  { words: [...] }        질문 낱말을 같은 말로 넓힌다 (grep은 그 가운데 하나라도)
//   region   { code: "11440" }       지역 이름 → 행정구역 코드 (카드의 region이 이 코드로 시작하면 맞음)
//   when     { span: "this_weekend" } 날짜 표현 → 기간
//   category { category: "행사" }     카테고리 낱말 → 카드의 카테고리
//   stop     {}                      버릴 말
//   relate   { categories: [...] }   이 카테고리의 질문에 붙일 관련 카테고리 (지역 · 날짜는 같게)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. Rule이 쓴다
export class RuleValues {
  static readonly SPANS = [
    'today',
    'tomorrow',
    'this_weekend',
    'next_weekend',
    'this_week',
    'next_week',
    'this_month',
    'next_month',
  ] as const;
  static readonly WORDS_MAX = 12;
  static readonly WORD_MAX = 30;
  private static readonly REGION = /^\d{2,10}$/;

  /** 낱말: 공백을 한 칸으로 · 소문자 (grep 칸이 소문자다) */
  static term(value: string): string {
    const term = value.replace(/\s+/g, ' ').trim().toLowerCase();
    if (term.length === 0) throw new RuleViolation('term은 비울 수 없어요');
    if (term.length > 60) throw new RuleViolation('term은 60자까지예요');
    return term;
  }

  /** 종류에 맞는 값만 받아 담는다. 모르는 칸 · 모양이 다르면 RuleViolation */
  static clean(kind: RuleKind, raw: Readonly<Record<string, unknown>>): Record<string, unknown> {
    const keys = Object.keys(raw);
    const only = (...allowed: string[]) => {
      const extra = keys.filter((k) => !allowed.includes(k));
      if (extra.length > 0)
        throw new RuleViolation(`${kind} 규칙에 없는 칸이에요: ${extra.join(', ')}`);
    };
    switch (kind) {
      case 'synonym':
        only('words');
        return { words: RuleValues.words(raw.words, 'words') };
      case 'region': {
        only('code');
        if (typeof raw.code !== 'string' || !RuleValues.REGION.test(raw.code))
          throw new RuleViolation('region 규칙의 code는 행정구역 코드(숫자 2~10자리)예요');
        return { code: raw.code };
      }
      case 'when': {
        only('span');
        if (!(RuleValues.SPANS as readonly unknown[]).includes(raw.span))
          throw new RuleViolation(`when 규칙의 span은 ${RuleValues.SPANS.join(' · ')} 중 하나예요`);
        return { span: raw.span };
      }
      case 'category': {
        only('category');
        const [category] = RuleValues.words([raw.category], 'category');
        return { category };
      }
      case 'stop':
        only();
        return {};
      case 'relate':
        only('categories');
        return { categories: RuleValues.words(raw.categories, 'categories') };
    }
  }

  private static words(value: unknown, field: string): string[] {
    if (!Array.isArray(value) || value.length === 0)
      throw new RuleViolation(`${field}는 낱말 목록이에요 (하나 이상)`);
    const words = [
      ...new Set(
        value.map((w) => {
          if (typeof w !== 'string') throw new RuleViolation(`${field}는 글자 목록이에요`);
          return w.replace(/\s+/g, ' ').trim().toLowerCase();
        }),
      ),
    ].filter((w) => w.length > 0);
    if (words.length === 0) throw new RuleViolation(`${field}를 비울 수 없어요`);
    if (words.length > RuleValues.WORDS_MAX)
      throw new RuleViolation(`${field}는 ${RuleValues.WORDS_MAX}개까지예요`);
    if (words.some((w) => w.length > RuleValues.WORD_MAX))
      throw new RuleViolation(`${field}의 낱말 하나는 ${RuleValues.WORD_MAX}자까지예요`);
    return words;
  }
}
