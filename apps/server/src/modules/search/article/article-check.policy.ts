import { RuleViolation } from '../../platform';
import BANNED from './banned.json';

/** 글 본문 (articles.body): 서버가 HTML로 그리고 S5에서 메일로도 쓴다 */
export interface ArticleBody {
  readonly title: string;
  readonly lead: string;
  readonly glance: readonly string[];
  readonly items: readonly { cardId: string; title: string; lines: readonly string[] }[];
  readonly related: readonly string[];
  readonly brief: readonly string[];
}

/** 검사에 쓰는 모집단의 카드 (id · 인용 · 한 줄) */
export interface CheckCard {
  readonly id: string;
  readonly quote: string;
  readonly line: string;
}

// 글 검사 (docs/검색.md 13b, AI 없음): 에이전트가 낸 글을 저장하기 전에 서버가 본다.
// 모양(줄 수 · 길이) → 모집단 밖 카드 → 원문 옮기기(카드 인용 · 한 줄과 40자 넘게 같음) → 금지 말 · 주소 · 전화번호 · 메일.
// 떨어지면 RuleViolation(problems에 까닭 전부)이고, 글 일은 한 번 더 받는다 (두 번째에 떨어지면 failed)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳
export class ArticleCheck {
  static readonly TITLE_MAX = 80;
  static readonly LEAD_MAX = 300;
  static readonly GLANCE = { min: 1, max: 3, chars: 120 };
  static readonly ITEMS = { min: 1, max: 12, lines: 3, chars: 200, title: 80 };
  static readonly RELATED_MAX = 6;
  static readonly BRIEF = { max: 5, chars: 120 };
  /** 카드의 글과 이만큼 이어서 같으면 옮긴 것으로 본다 */
  static readonly COPY_RUN = 40;
  private static readonly PATTERNS = BANNED.patterns.map(
    ([name, source]) => [name, new RegExp(source as string, 'i')] as const,
  );

  /** 모양 검사. 어긋난 칸을 모두 모아 422 */
  static shape(body: ArticleBody): void {
    const problems: string[] = [];
    const text = (name: string, value: string, max: number) => {
      if (value.trim().length === 0) problems.push(`${name}: 비어 있어요`);
      else if (value.length > max) problems.push(`${name}: ${value.length}자 (${max}자까지)`);
    };
    const list = (
      name: string,
      values: readonly string[],
      min: number,
      max: number,
      chars: number,
    ) => {
      if (values.length < min || values.length > max)
        problems.push(`${name}: ${values.length}줄 (${min}~${max}줄)`);
      for (const [i, v] of values.entries()) text(`${name}[${i}]`, v, chars);
    };
    text('title', body.title, ArticleCheck.TITLE_MAX);
    text('lead', body.lead, ArticleCheck.LEAD_MAX);
    const g = ArticleCheck.GLANCE;
    list('glance', body.glance, g.min, g.max, g.chars);
    const it = ArticleCheck.ITEMS;
    if (body.items.length < it.min || body.items.length > it.max)
      problems.push(`items: ${body.items.length}개 (${it.min}~${it.max}개)`);
    body.items.forEach((item, i) => {
      text(`items[${i}].title`, item.title, it.title);
      list(`items[${i}].lines`, item.lines, 1, it.lines, it.chars);
    });
    if (body.related.length > ArticleCheck.RELATED_MAX)
      problems.push(`related: ${body.related.length}개 (${ArticleCheck.RELATED_MAX}개까지)`);
    list('brief', body.brief, 0, ArticleCheck.BRIEF.max, ArticleCheck.BRIEF.chars);
    if (problems.length > 0) throw new RuleViolation('글 모양이 맞지 않아요', problems);
  }

  /** 모집단 · 옮기기 · 금지 말 검사. cards는 그 모집단의 카드 전부 */
  static against(body: ArticleBody, cards: readonly CheckCard[]): void {
    const ids = new Set(cards.map((c) => c.id));
    const outside = [...body.items.map((i) => i.cardId), ...body.related].filter(
      (id) => !ids.has(id),
    );
    if (outside.length > 0)
      throw new RuleViolation(`모집단에 없는 카드예요: ${[...new Set(outside)].join(', ')}`);
    const problems: string[] = [];
    const sources = cards
      .flatMap((c) => [c.quote, c.line])
      .filter((s) => s.length > ArticleCheck.COPY_RUN);
    for (const [name, value] of ArticleCheck.texts(body)) {
      if (sources.some((s) => ArticleCheck.copies(value, s)))
        problems.push(`${name}: 원문을 옮겼어요. 우리 문장으로 써 주세요`);
      for (const word of BANNED.words)
        if (value.includes(word)) problems.push(`${name}: 쓰지 않는 말 "${word}"`);
      for (const [label, re] of ArticleCheck.PATTERNS)
        if (re.test(value))
          problems.push(`${name}: ${label}는 글에 쓰지 않아요 (출처는 화면이 붙여요)`);
    }
    if (problems.length > 0) throw new RuleViolation('글이 검사를 지나지 못했어요', problems);
  }

  /** 글의 모든 글자 칸 (이름 · 값) */
  private static texts(body: ArticleBody): [string, string][] {
    return [
      ['title', body.title],
      ['lead', body.lead],
      ...body.glance.map((v, i): [string, string] => [`glance[${i}]`, v]),
      ...body.items.flatMap((item, i): [string, string][] => [
        [`items[${i}].title`, item.title],
        ...item.lines.map((v, k): [string, string] => [`items[${i}].lines[${k}]`, v]),
      ]),
      ...body.brief.map((v, i): [string, string] => [`brief[${i}]`, v]),
    ];
  }

  /** value 안에 source의 COPY_RUN자 넘는 조각이 그대로 있는가 (공백은 하나로) */
  private static copies(value: string, source: string): boolean {
    const v = value.replace(/\s+/g, ' ');
    const s = source.replace(/\s+/g, ' ');
    const run = ArticleCheck.COPY_RUN + 1;
    if (v.length < run) return false;
    for (let i = 0; i + run <= s.length; i += 1) if (v.includes(s.slice(i, i + run))) return true;
    return false;
  }
}
