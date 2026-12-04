import { createHash } from 'node:crypto';
import { BaseEntity, Conflict, RuleViolation, TableEntity, ValueList } from '../../platform';
import {
  CARD_CREATED_BY,
  CARD_KIND,
  CARD_VISIBILITY,
  type CardNew,
  type CardRow,
} from '../search.tables';
import { CardView } from './card.view';
import { CardFacts, type FactValue } from './card-facts.policy';

/** 카드를 넣는 쪽 */
type Writer = CardRow['created_by'];

// 카드 (search.cards, docs/검색.md 5장): grep에 유리한, 구조를 가진 짧은 글. 원문 페이지를 옮기지 않는다.
// 추가만 한다 (원칙 2, 트리거): 내용은 바꾸지 않고, 바뀐 내용은 새 카드를 쌓아 옛 카드의 replacedBy에 한 번 적는다.
// 바꿀 수 있는 것은 공개 여부(관리자)뿐이다. grep 칸 · 내용 해시는 여기서 만든다
export class Card extends TableEntity<CardRow, CardNew> {
  static readonly OWNER: Writer = 'owner';
  static readonly AI: Writer = 'ai';
  static readonly TITLE_MAX = 200;
  static readonly LINE_MAX = 200;
  static readonly QUOTE_MAX = 300;
  static readonly CATEGORY_MAX = 30;
  static readonly TOPICS_MAX = 12;
  static readonly TOPIC_MAX = 30;
  private static readonly DATE = /^\d{4}-\d{2}-\d{2}$/;
  private static readonly REGION = /^\d{2,10}$/;

  static open(
    fields: {
      spaceId: string;
      kind: string;
      category: string;
      title: string;
      line: string;
      facts: Readonly<Record<string, unknown>>;
      region: string | null;
      startsOn: string | null;
      endsOn: string | null;
      topics: readonly string[];
      quote: string;
      url: string;
      sourceName: string;
      license: string;
      fetchedAt: Date | null;
      visibility: string;
      expiresAt: Date | null;
      taskId: string | null;
      createdBy: Writer;
    },
    now: Date,
  ): Card {
    if (!ValueList.has(CARD_KIND, fields.kind))
      throw new RuleViolation(`kind는 ${CARD_KIND.join(' · ')} 중 하나예요`);
    if (!ValueList.has(CARD_VISIBILITY, fields.visibility))
      throw new RuleViolation(`visibility는 ${CARD_VISIBILITY.join(' · ')} 중 하나예요`);
    if (!ValueList.has(CARD_CREATED_BY, fields.createdBy))
      throw new RuleViolation('카드를 넣는 쪽을 알 수 없어요');
    const category = Card.text(fields.category, 'category', Card.CATEGORY_MAX, true);
    const title = Card.text(fields.title, 'title', Card.TITLE_MAX, true);
    const line = Card.text(fields.line, 'line', Card.LINE_MAX, true);
    const quote = Card.text(fields.quote, 'quote', Card.QUOTE_MAX, false);
    if (fields.kind === 'news' && quote)
      throw new RuleViolation('뉴스 카드에는 원문 인용을 넣지 않아요 (제목 · 한 줄 · 링크만)');
    const facts = CardFacts.clean(fields.facts);
    const url = Card.httpsUrl(fields.url);
    const sourceName = Card.text(fields.sourceName, 'sourceName', 100, true);
    const license = Card.text(fields.license, 'license', 60, false);
    if (fields.region !== null && !Card.REGION.test(fields.region))
      throw new RuleViolation('region은 행정구역 코드(숫자 2~10자리)예요');
    const startsOn = Card.date(fields.startsOn, 'startsOn');
    const endsOn = Card.date(fields.endsOn, 'endsOn');
    if (startsOn && endsOn && endsOn < startsOn)
      throw new RuleViolation('끝 날짜가 시작 날짜보다 앞이에요');
    const topics = Card.topics(fields.topics);
    const digest = Card.digest([
      url,
      fields.kind,
      category,
      title,
      line,
      facts,
      fields.region,
      startsOn,
      endsOn,
      topics,
      quote,
    ]);
    return new Card(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        kind: fields.kind,
        category,
        title,
        line,
        facts,
        region: fields.region,
        starts_on: startsOn,
        ends_on: endsOn,
        topics,
        quote,
        url,
        source_name: sourceName,
        license,
        fetched_at: fields.fetchedAt ?? now,
        grep_text: Card.grepText(category, title, line, facts, quote, topics),
        digest,
        visibility: fields.visibility,
        expires_at: fields.expiresAt,
        replaced_by: null,
        task_id: fields.taskId,
        created_by: fields.createdBy,
        created_at: now,
      },
      true,
    );
  }

  static restore(row: CardRow): Card {
    return new Card(row);
  }

  /** 같은 내용인지 견줄 해시 (공간 안에서 하나) */
  get digest(): string {
    return this.row.digest;
  }

  /** 이 카드를 새 카드로 바꾼다 (옛 카드에 한 번만 적는다) */
  replaceWith(next: Card): void {
    if (this.row.replaced_by !== null) throw new Conflict('이미 다른 카드로 바뀐 카드예요');
    if (next.id === this.id) throw new RuleViolation('같은 카드로 바꿀 수 없어요');
    this.put('replaced_by', next.id);
  }

  /** 공개 여부 (관리자). AI가 넣은 카드도 관리자가 공개할 수 있다 */
  show(visibility: string): void {
    if (!ValueList.has(CARD_VISIBILITY, visibility))
      throw new RuleViolation(`visibility는 ${CARD_VISIBILITY.join(' · ')} 중 하나예요`);
    this.put('visibility', visibility);
  }

  view(): CardView {
    return new CardView(this.row);
  }

  /** 공백을 한 칸으로 줄이고 길이 · 연락처를 본다 */
  private static text(value: string, field: string, max: number, required: boolean): string {
    const text = value.replace(/\s+/g, ' ').trim();
    if (required && text.length === 0) throw new RuleViolation(`${field}는 비울 수 없어요`);
    if (text.length > max) throw new RuleViolation(`${field}는 ${max}자까지예요`);
    CardFacts.assertNoContact(text, field);
    return text;
  }

  private static httpsUrl(value: string): string {
    let url: URL;
    try {
      url = new URL(value.trim());
    } catch {
      throw new RuleViolation('url은 주소 모양이어야 해요');
    }
    if (url.protocol !== 'https:') throw new RuleViolation('url은 https 주소만 받아요');
    return url.toString();
  }

  private static date(value: string | null, field: string): string | null {
    if (value === null) return null;
    const ok = Card.DATE.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime());
    if (!ok) throw new RuleViolation(`${field}는 YYYY-MM-DD 날짜예요`);
    return value;
  }

  private static topics(values: readonly string[]): string[] {
    const topics = [
      ...new Set(values.map((t) => t.replace(/\s+/g, ' ').trim().toLowerCase())),
    ].filter((t) => t.length > 0);
    if (topics.length > Card.TOPICS_MAX)
      throw new RuleViolation(`topics는 ${Card.TOPICS_MAX}개까지예요`);
    if (topics.some((t) => t.length > Card.TOPIC_MAX))
      throw new RuleViolation(`주제 하나는 ${Card.TOPIC_MAX}자까지예요`);
    return topics;
  }

  /** grep 칸: 카테고리 · 제목 · 한 줄 · 사실 · 인용 · 주제를 소문자로 (pg_bigm은 대소문자를 가린다) */
  private static grepText(
    category: string,
    title: string,
    line: string,
    facts: Readonly<Record<string, FactValue>>,
    quote: string,
    topics: readonly string[],
  ): string {
    return [category, title, line, ...CardFacts.words(facts), quote, ...topics]
      .filter((s) => s.length > 0)
      .join('\n')
      .toLowerCase();
  }

  private static digest(parts: readonly unknown[]): string {
    return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  }
}
