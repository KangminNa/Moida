import { RuleViolation } from '../../platform';

/** 항목 하나에서 뽑은 카드 칸 */
export interface FeedCardFields {
  readonly title: string;
  readonly line: string;
  readonly url: string;
  readonly startsOn: string | null;
  readonly endsOn: string | null;
  readonly region: string | null;
  readonly facts: Readonly<Record<string, string>>;
}

// API 답 → 카드 칸 (docs/검색.md 13f, AI 없음). 칸 맞추기는 칸마다 틀 글 하나: `{항목.안의.자리}`를 그 값으로 바꾼다.
//   title · line · url은 꼭, startsOn · endsOn · region은 골라서, `fact.<이름>`은 사실 칸 (8개까지).
//   날짜는 20261205 · 2026-12-05 · 2026.12.05를 받아 YYYY-MM-DD로. 빈 값이 된 골라 쓰는 칸은 null
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. FeedService가 쓴다
export class FeedItems {
  static readonly MAX = 50;
  static readonly FACTS_MAX = 8;
  private static readonly REQUIRED = ['title', 'line', 'url'] as const;
  private static readonly OPTIONAL = ['startsOn', 'endsOn', 'region'] as const;
  private static readonly SLOT = /\{([^{}]+)\}/g;
  private static readonly PATH = /^[A-Za-z0-9_$-]+(\.[A-Za-z0-9_$-]+)*$/;

  /** 관리자가 준 칸 맞추기를 본다 */
  static assertFields(fields: Readonly<Record<string, string>>): void {
    const names = Object.keys(fields);
    for (const name of FeedItems.REQUIRED)
      if (!fields[name]?.trim()) throw new RuleViolation(`칸 맞추기에 ${name}가 있어야 해요`);
    const facts = names.filter((n) => n.startsWith('fact.'));
    if (facts.length > FeedItems.FACTS_MAX)
      throw new RuleViolation(`사실 칸은 ${FeedItems.FACTS_MAX}개까지예요`);
    for (const name of names) {
      const known =
        (FeedItems.REQUIRED as readonly string[]).includes(name) ||
        (FeedItems.OPTIONAL as readonly string[]).includes(name) ||
        /^fact\.[^.\s]{1,30}$/.test(name);
      if (!known) throw new RuleViolation(`모르는 칸이에요: ${name}`);
      const template = fields[name] ?? '';
      if (template.length > 300) throw new RuleViolation(`${name}의 틀은 300자까지예요`);
      for (const [, path] of template.matchAll(FeedItems.SLOT))
        if (!FeedItems.PATH.test((path ?? '').trim()))
          throw new RuleViolation(`${name}의 {${path}}는 점으로 이은 이름이어야 해요`);
    }
  }

  /** 답에서 항목 목록 (items_path가 가리키는 배열, 하나면 그 하나). 앞의 MAX개만 */
  static list(body: unknown, itemsPath: string): Record<string, unknown>[] {
    const found = itemsPath.trim() === '' ? body : FeedItems.at(body, itemsPath.trim());
    const items = Array.isArray(found) ? found : found && typeof found === 'object' ? [found] : [];
    return items
      .filter(
        (i): i is Record<string, unknown> => !!i && typeof i === 'object' && !Array.isArray(i),
      )
      .slice(0, FeedItems.MAX);
  }

  /** 항목 하나를 카드 칸으로 */
  static card(
    item: Record<string, unknown>,
    fields: Readonly<Record<string, string>>,
  ): FeedCardFields {
    const fill = (name: string) => FeedItems.fill(fields[name] ?? '', item);
    const optional = (name: string) => fill(name) || null;
    const facts: Record<string, string> = {};
    for (const name of Object.keys(fields).filter((n) => n.startsWith('fact.'))) {
      const value = fill(name);
      if (value) facts[name.slice(5)] = value.slice(0, 200);
    }
    return {
      title: fill('title'),
      line: fill('line'),
      url: fill('url'),
      startsOn: FeedItems.day(optional('startsOn')),
      endsOn: FeedItems.day(optional('endsOn')),
      region: optional('region'),
      facts,
    };
  }

  /** 틀의 {자리}를 항목의 값으로 (없거나 객체면 빈 글). 공백은 한 칸으로 */
  static fill(template: string, item: Record<string, unknown>): string {
    return template
      .replace(FeedItems.SLOT, (_, path: string) => {
        const value = FeedItems.at(item, path.trim());
        return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
          ? String(value)
          : '';
      })
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private static at(value: unknown, path: string): unknown {
    let here = value;
    for (const part of path.split('.')) {
      if (!here || typeof here !== 'object') return undefined;
      here = (here as Record<string, unknown>)[part];
    }
    return here;
  }

  private static day(value: string | null): string | null {
    if (value === null) return null;
    const digits = value.replace(/[.\-/\s]/g, '').slice(0, 8);
    if (!/^\d{8}$/.test(digits)) return null;
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
  }
}
