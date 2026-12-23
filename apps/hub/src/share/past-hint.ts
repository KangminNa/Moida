import { HintText } from './hint-text';

/**
 * "지난번" 같은 말에 붙이는 안내 한 줄 (F2, docs/세션.md 11장). 고르지 않고 도구가 있다고만 알려 기다림이 없다.
 * 지금 대화를 가리키는 말(아까 · 방금)에는 붙이지 않는다. 잘못 잡아도 한 줄이라 넓게 잡는다
 */
// biome-ignore lint/complexity/noStaticOnlyClass: 말 판정과 글을 한 곳에
export class PastHint {
  /** 한 대화에 붙이는 수 */
  static readonly MAX = 3;
  private static readonly PAST = new RegExp(
    [
      '지난\\s?번|저번|예전에|이전에',
      '(지난|이전|저번)\\s?(세션|대화|작업)',
      '지난\\s?주|어제|그저께|그제',
      '\\d{1,2}월\\s?\\d{1,2}일|\\b20\\d\\d-\\d\\d-\\d\\d\\b',
      '\\blast (time|week|session)\\b|\\bprevious(ly)? (session|chat|conversation)\\b|\\byesterday\\b',
    ].join('|'),
    'i',
  );
  static fits(prompt: string): boolean {
    return PastHint.PAST.test(prompt);
  }

  static line(): string {
    return HintText.of('context-hint');
  }
}
