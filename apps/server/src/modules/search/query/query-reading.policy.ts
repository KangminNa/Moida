import { createHash } from 'node:crypto';
import type { WhenSpan } from '../rule/rule-value.policy';
import type { RuleRow } from '../search.tables';

/** 질문 읽기에 쓰는 규칙 한 줄 (쓰는 규칙만, 기본 사전은 id가 null) */
export type ReadingRule = Pick<RuleRow, 'kind' | 'term' | 'value'> & {
  readonly id: string | null;
  readonly version: number;
};

/** 질문을 읽은 결과 (docs/검색.md 13.3의 reading + 열쇠 · 쓴 규칙) */
export interface Reading {
  readonly words: readonly string[];
  readonly region: string | null;
  readonly from: string | null;
  readonly to: string | null;
  readonly categories: readonly string[];
  /** 관련 붙이기(relate)로 더 볼 카테고리 */
  readonly related: readonly string[];
  /** 같은 질문인지 가리는 열쇠: 읽은 결과를 정해진 순서로 */
  readonly key: string;
  /** 쓴 DB 규칙 (id · 버전), 모집단 해시의 rules_digest가 된다 */
  readonly rulesDigest: string;
  readonly ruleIds: readonly string[];
}

// 질문 읽기 (docs/검색.md 4장 ①, AI 없음): 질문 + 쓰는 규칙 + 오늘(Asia/Seoul) → 낱말 · 지역 · 기간 · 카테고리 · 열쇠.
// 순서: 소문자 · 기호 빼기 → 낱말 끝의 조사 떼기 → 긴 규칙 낱말부터 찾아 쓰고 지운다 → 남은 낱말에 같은 말을 더한다.
// 코드의 기본 사전(날짜 표현 · 버릴 말)이 있고, 같은 종류 · 낱말의 DB 규칙이 있으면 DB 규칙을 쓴다. 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. SearchQuery가 쓴다
export class QueryReading {
  static readonly Q_MAX = 200;
  /** 떼는 조사 (긴 것부터). 떼고 남는 것이 두 글자 이상일 때만 */
  private static readonly PARTICLES = [
    '에서는',
    '으로는',
    '까지는',
    '부터는',
    '에서',
    '으로',
    '까지',
    '부터',
    '에게',
    '한테',
    '이랑',
    '처럼',
    '은',
    '는',
    '이',
    '가',
    '을',
    '를',
    '에',
    '의',
    '로',
    '와',
    '과',
    '도',
    '만',
    '랑',
  ];
  /** 기본 사전: 날짜 표현 · 버릴 말 (DB 규칙이 같은 낱말이면 그쪽) */
  private static readonly BASE: readonly ReadingRule[] = [
    ...(
      [
        ['오늘', 'today'],
        ['내일', 'tomorrow'],
        ['이번 주말', 'this_weekend'],
        ['주말', 'this_weekend'],
        ['다음 주말', 'next_weekend'],
        ['이번 주', 'this_week'],
        ['다음 주', 'next_week'],
        ['이번 달', 'this_month'],
        ['다음 달', 'next_month'],
      ] as const
    ).map(([term, span]) => ({
      id: null,
      version: 0,
      kind: 'when' as const,
      term,
      value: { span },
    })),
    ...[
      '추천',
      '추천해줘',
      '추천해 줘',
      '추천해주세요',
      '알려줘',
      '알려 줘',
      '알려주세요',
      '찾아줘',
      '찾아주세요',
      '보여줘',
      '해줘',
      '하는',
      '있는',
      '갈 만한',
      '갈만한',
      '어디',
      '뭐',
      '있어',
      '좀',
      '정보',
    ].map((term) => ({ id: null, version: 0, kind: 'stop' as const, term, value: {} })),
  ];

  /** 질문을 읽는다. today는 Asia/Seoul의 오늘 (YYYY-MM-DD) */
  static read(q: string, rules: readonly ReadingRule[], today: string): Reading {
    const text = QueryReading.tokens(q).join(' ');
    const dictionary = QueryReading.dictionary(rules);
    let rest = ` ${text} `;
    const used: ReadingRule[] = [];
    let region: string | null = null;
    let span: WhenSpan | null = null;
    const categories = new Set<string>();
    for (const rule of dictionary) {
      if (rule.kind === 'synonym' || rule.kind === 'relate') continue;
      const at = ` ${rule.term} `;
      if (!rest.includes(at)) continue;
      rest = rest.replaceAll(at, ' ');
      used.push(rule);
      const value = rule.value as Record<string, unknown>;
      if (rule.kind === 'region' && region === null) region = String(value.code);
      if (rule.kind === 'when' && span === null) span = value.span as WhenSpan;
      if (rule.kind === 'category') categories.add(String(value.category));
    }
    const words = new Set<string>();
    for (const word of rest.split(' ').filter((w) => w.length > 0)) {
      words.add(word);
      const synonym = dictionary.find((r) => r.kind === 'synonym' && r.term === word);
      if (synonym) {
        used.push(synonym);
        for (const w of (synonym.value as { words: string[] }).words) words.add(w);
      }
    }
    const related = new Set<string>();
    for (const rule of dictionary) {
      if (rule.kind !== 'relate' || !(categories.has(rule.term) || words.has(rule.term))) continue;
      used.push(rule);
      for (const c of (rule.value as { categories: string[] }).categories)
        if (!categories.has(c)) related.add(c);
    }
    const [from, to] = span === null ? [null, null] : QueryReading.range(span, today);
    const sortedWords = [...words].sort();
    const sortedCategories = [...categories].sort();
    const key = [
      `w=${sortedWords.join(',')}`,
      `r=${region ?? ''}`,
      `d=${from ?? ''}~${to ?? ''}`,
      `c=${sortedCategories.join(',')}`,
    ]
      .join('|')
      .slice(0, 600);
    const fromDb = used.filter((r): r is ReadingRule & { id: string } => r.id !== null);
    const ruleRefs = [...new Set(fromDb.map((r) => `${r.id}:${r.version}`))].sort();
    return {
      words: sortedWords,
      region,
      from,
      to,
      categories: sortedCategories,
      related: [...related].sort(),
      key,
      rulesDigest: createHash('sha256').update(ruleRefs.join('\n')).digest('hex'),
      ruleIds: [...new Set(fromDb.map((r) => r.id))],
    };
  }

  /** Asia/Seoul의 오늘 (YYYY-MM-DD) */
  static today(now: Date): string {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(now);
  }

  /** 소문자 · 기호를 빈칸으로 · 낱말마다 조사 떼기 */
  private static tokens(q: string): string[] {
    return q
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter((t) => t.length > 0)
      .map((t) => {
        const particle = QueryReading.PARTICLES.find(
          (p) => t.endsWith(p) && t.length - p.length >= 2,
        );
        return particle ? t.slice(0, -particle.length) : t;
      });
  }

  /** DB 규칙이 기본 사전의 같은 종류 · 낱말을 덮는다. 긴 낱말부터 */
  private static dictionary(rules: readonly ReadingRule[]): ReadingRule[] {
    const own = new Set(rules.map((r) => `${r.kind}:${r.term}`));
    return [...rules, ...QueryReading.BASE.filter((r) => !own.has(`${r.kind}:${r.term}`))].sort(
      (a, b) => b.term.length - a.term.length || (a.id === null ? 1 : 0) - (b.id === null ? 1 : 0),
    );
  }

  /** 기간 → [처음, 끝] (YYYY-MM-DD, 끝 포함). 주는 월요일부터, 주말은 토 · 일 */
  private static range(span: WhenSpan, today: string): [string, string] {
    const day = new Date(`${today}T00:00:00Z`);
    const shift = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    const weekday = (day.getUTCDay() + 6) % 7; // 월 0 … 일 6
    const monday = shift(day, -weekday);
    const month = (n: number) => {
      const first = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + n, 1));
      const last = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + n + 1, 0));
      return [iso(first), iso(last)] as [string, string];
    };
    switch (span) {
      case 'today':
        return [today, today];
      case 'tomorrow':
        return [iso(shift(day, 1)), iso(shift(day, 1))];
      case 'this_weekend':
        return [iso(shift(monday, 5)), iso(shift(monday, 6))];
      case 'next_weekend':
        return [iso(shift(monday, 12)), iso(shift(monday, 13))];
      case 'this_week':
        return [today, iso(shift(monday, 6))];
      case 'next_week':
        return [iso(shift(monday, 7)), iso(shift(monday, 13))];
      case 'this_month':
        return [today, month(0)[1]];
      case 'next_month':
        return month(1);
    }
  }
}
