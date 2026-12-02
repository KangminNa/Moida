import { RuleViolation } from '../../../apps/server/src/plugin-api';

/** 검색 한 번의 입력 */
export type SearchAsk = { query: string; freshDays: number | null; site: string | null };

// 검색어 문지기 (Moida 2 찾기): 비공개 자료 · 개인정보 · 비밀값이 검색 회사로 나가지 않게 모양으로 거른다. 상태 없음.
// 완벽하지 않다: 지시문이 먼저 막고(비공개 자료를 검색어로 쓰지 않는다) 여기서는 흔한 모양만 막는다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳
export class SearchQuery {
  static readonly MAX = 200;
  /** 한 검색어의 낱말 수 (긴 문장을 그대로 옮긴 것은 막는다) */
  private static readonly WORDS_MAX = 32;
  private static readonly BLOCKED: readonly [RegExp, string][] = [
    [/[\w.+-]+@[\w-]+\.[\w.]+/, '메일 주소'],
    [/01[016789][-\s.]?\d{3,4}[-\s.]?\d{4}/, '전화번호'],
    [/\d{6}[-\s]?[1-4]\d{6}/, '주민등록번호'],
    [/(?:\d[ -]?){13,19}/, '카드 번호 같은 긴 숫자'],
    [/\b(?:sk|pk|rk|ghp|gho|xox[abp]|AKIA)[-_]?[A-Za-z0-9]{12,}/, '키 · 토큰'],
    [/[A-Za-z0-9+/_-]{40,}/, '키 · 토큰 같은 긴 글자'],
    [/비밀번호|password|passwd|인증번호/i, '비밀번호 · 인증번호'],
  ];
  private static readonly DOMAIN = /^(?=.{1,100}$)([a-z0-9-]+\.)+[a-z]{2,}$/i;

  /** 검색어를 거른다. 막히면 RuleViolation (무엇이 막혔는지만, 검색어는 되풀이하지 않는다) */
  static check(query: string): string {
    const q = query.replace(/\s+/g, ' ').trim();
    if (q.length < 1 || q.length > SearchQuery.MAX)
      throw new RuleViolation(`검색어는 1~${SearchQuery.MAX}자예요`);
    if (q.split(' ').length > SearchQuery.WORDS_MAX)
      throw new RuleViolation('검색어는 키워드 몇 개로 짧게 써요 (긴 문장은 보내지 않아요)');
    for (const [pattern, what] of SearchQuery.BLOCKED)
      if (pattern.test(q))
        throw new RuleViolation(
          `검색어에 ${what}가 있어 보내지 않았어요 (비공개 · 개인정보는 검색하지 않아요)`,
        );
    return q;
  }

  /** site 칸: 도메인 하나 (http · 경로 없이). 틀리면 RuleViolation, 비면 null */
  static site(raw: string | null): string | null {
    const s = (raw ?? '')
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/\/.*$/, '');
    if (s === '') return null;
    if (!SearchQuery.DOMAIN.test(s))
      throw new RuleViolation('site는 도메인 하나예요 (예: docs.python.org)');
    return s;
  }

  /** 설정의 도메인 목록 (한 줄에 하나, 틀린 줄은 버린다) */
  static domains(raw: string | undefined): string[] {
    return (raw ?? '')
      .split(/\r?\n/)
      .map((l) =>
        l
          .trim()
          .toLowerCase()
          .replace(/^https?:\/\//, '')
          .replace(/\/.*$/, ''),
      )
      .filter((l) => SearchQuery.DOMAIN.test(l));
  }
}
