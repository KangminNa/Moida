import { RuleViolation } from '../../platform';

/** 사실 칸 하나의 값: 글자 (무료 여부만 참·거짓) */
export type FactValue = string | boolean;

// 카드의 사실(facts) 칸과 개인 연락처 검사 (docs/검색.md 5.1). 사실은 정해진 키만 받고, 개인 연락처(휴대전화 · 메일)는
// 어느 칸에도 받지 않는다 (공개 검색에 개인정보가 실리지 않게). 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. Card가 쓴다
export class CardFacts {
  /** 받는 키: 시간 · 장소 이름 · 주소 · 가격 · 무료 · 주최 · 대상 나이 · 신청 마감 */
  static readonly KEYS: readonly string[] = [
    'time',
    'place',
    'address',
    'price',
    'free',
    'host',
    'age',
    'deadline',
  ];
  static readonly VALUE_MAX = 100;
  /** 휴대전화 (010 · 011 · 016~019, +82 포함) */
  private static readonly MOBILE = /(?:\+?82[-\s.]?|\b0)1[016789][-\s.]?\d{3,4}[-\s.]?\d{4}\b/;
  private static readonly EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/;

  /** 들어온 사실을 검사해 키 순서대로 담는다. 모르는 키 · 긴 값 · 연락처는 RuleViolation */
  static clean(raw: Readonly<Record<string, unknown>>): Record<string, FactValue> {
    const out: Record<string, FactValue> = {};
    for (const key of Object.keys(raw)) {
      if (!CardFacts.KEYS.includes(key))
        throw new RuleViolation(
          `모르는 사실 키예요: ${key} (${CardFacts.KEYS.join(' · ')} 중 하나)`,
        );
    }
    for (const key of CardFacts.KEYS) {
      const value = raw[key];
      if (value === undefined || value === null || value === '') continue;
      if (key === 'free') {
        if (typeof value !== 'boolean') throw new RuleViolation('free는 true나 false예요');
        out[key] = value;
        continue;
      }
      if (typeof value !== 'string') throw new RuleViolation(`${key}는 글자예요`);
      const text = value.replace(/\s+/g, ' ').trim();
      if (text.length > CardFacts.VALUE_MAX)
        throw new RuleViolation(`${key}는 ${CardFacts.VALUE_MAX}자까지예요`);
      CardFacts.assertNoContact(text, key);
      if (text) out[key] = text;
    }
    return out;
  }

  /** 개인 연락처가 있으면 RuleViolation (칸 이름을 알린다) */
  static assertNoContact(text: string, field: string): void {
    if (CardFacts.MOBILE.test(text) || CardFacts.EMAIL.test(text))
      throw new RuleViolation(`${field}에 개인 연락처(휴대전화 · 메일)는 넣지 않아요`);
  }

  /** grep 칸에 싣는 사실의 글자 */
  static words(facts: Readonly<Record<string, FactValue>>): string[] {
    return Object.entries(facts).map(([key, value]) =>
      typeof value === 'boolean' ? (value && key === 'free' ? '무료' : '') : value,
    );
  }
}
