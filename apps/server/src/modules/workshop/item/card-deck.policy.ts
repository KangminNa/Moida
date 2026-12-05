import { RuleViolation } from '../../platform';
import type { CardSlots } from './card-render.gateway';

/** 슬롯 하나의 정의 (템플릿 html에서 읽은 것, TemplateSlots) */
interface SlotDef {
  readonly name: string;
  readonly type: 'text' | 'image';
}

// 카드뉴스 한 묶음의 슬롯 값 (작업장 W4b, docs/작업장.md 15.2): 장마다 { slots: { 이름: 값 } }.
// 글자 슬롯은 글자, 그림 슬롯은 같은 작업의 그림 파일 버전 id. 적지 않은 슬롯은 템플릿의 처음 내용 그대로 찍힌다.
// 저장하는 모양(card_slots)은 그림을 id로 두고, 찍을 때만 data: 주소로 바꾼다
export class CardDeck {
  static readonly PAGES_MAX = 20;
  static readonly TEXT_MAX = 2000;
  private static readonly UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  private constructor(private readonly cards: readonly Readonly<Record<string, string>>[]) {}

  /** 템플릿의 슬롯과 맞춰 본다: 장 수 1~20(card_pages), 모르는 슬롯 · 틀린 값(card_slot) */
  static of(defs: readonly SlotDef[], raw: readonly Readonly<Record<string, unknown>>[]): CardDeck {
    if (raw.length < 1 || raw.length > CardDeck.PAGES_MAX)
      throw new RuleViolation(`카드는 1~${CardDeck.PAGES_MAX}장이에요`).because('card_pages');
    const types = new Map(defs.map((d) => [d.name, d.type]));
    const cards = raw.map((slots, i) => {
      const card: Record<string, string> = {};
      for (const [name, value] of Object.entries(slots)) {
        const type = types.get(name);
        if (!type) CardDeck.fail(`${i + 1}장: 템플릿에 없는 슬롯 ${name}`);
        if (typeof value !== 'string') CardDeck.fail(`${i + 1}장: ${name}은 글자로 적어요`);
        if (type === 'text' && value.length > CardDeck.TEXT_MAX)
          CardDeck.fail(`${i + 1}장: ${name}은 ${CardDeck.TEXT_MAX}자까지예요`);
        if (type === 'image' && !CardDeck.UUID.test(value))
          CardDeck.fail(`${i + 1}장: ${name}에는 그림 파일 버전의 id를 적어요`);
        card[name] = type === 'image' ? value.toLowerCase() : value;
      }
      return card;
    });
    return new CardDeck(cards);
  }

  get pages(): number {
    return this.cards.length;
  }

  /** 그림 슬롯이 가리키는 버전 id들 (겹치지 않게) */
  imageIds(defs: readonly SlotDef[]): string[] {
    const images = new Set(defs.filter((d) => d.type === 'image').map((d) => d.name));
    const ids = new Set<string>();
    for (const card of this.cards)
      for (const [name, value] of Object.entries(card)) if (images.has(name)) ids.add(value);
    return [...ids];
  }

  /** 찍을 값: 그림은 data: 주소로 (images에 없으면 card_slot) */
  filled(defs: readonly SlotDef[], images: ReadonlyMap<string, string>): CardSlots[] {
    const types = new Map(defs.map((d) => [d.name, d.type]));
    return this.cards.map((card) => {
      const out: Record<string, { text: string } | { image: string }> = {};
      for (const [name, value] of Object.entries(card)) {
        if (types.get(name) !== 'image') {
          out[name] = { text: value };
          continue;
        }
        const url = images.get(value);
        if (!url) CardDeck.fail(`${name}: 이 작업의 그림 파일 버전이 아니에요`);
        out[name] = { image: url };
      }
      return out;
    });
  }

  /** 버전에 남기는 모양 (item_versions.card_slots) */
  toJSON() {
    return { cards: this.cards.map((slots) => ({ slots })) };
  }

  private static fail(message: string): never {
    throw new RuleViolation(message).because('card_slot');
  }
}
