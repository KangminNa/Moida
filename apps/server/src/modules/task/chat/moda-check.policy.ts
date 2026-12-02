import type { ChatReviewVerdict } from './chat.view';
import { ChatReview } from './chat-review.policy';

// Moda 판단 (검토 루프 3단계, ReviewLoop에서 나눔 2026-12-02): 대표가 완료 조건마다 확인한 판정(result-accept)을 읽는 규칙과
// 그 지시문의 자리. 대표가 통과라고 적어도 확인하지 못한 조건 · 관리자에게 테스트를 맡긴 답 · 조건 없는 통과는 서버가 떨어뜨린다. 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. 검토 루프의 서비스가 쓴다
export class ModaCheck {
  /** 대표가 확인하지 못했다고 적은 조건 (ok라고 적어도 떨어짐) */
  private static readonly UNVERIFIED =
    /확인하지 못|확인 못|확인할 수 없|검증하지 못|미검증|모름|알 수 없/;
  /** 관리자에게 테스트 · 확인을 맡기는 말 (코디네이터 요청 2026-11-29: "새로고침해서 삭제해 보시고 알려 주세요") */
  private static readonly ASKS_ADMIN: readonly RegExp[] = [
    /확인해\s*(주세요|주시고|주시면|주실|보세요|보시고|보시면|봐\s*주)/,
    /(눌러|해|써|열어|들어가|새로고침해|테스트해|시험해|실행해|접속해)\s*보(시고|시면|시길|세요|셔야|아\s*주)/,
    /직접\s*(확인|테스트|시험|눌러)/,
    /테스트\s*(부탁|해\s*주)/,
  ];
  private static readonly NOTE_MAX = 300;
  private static readonly NOTES_MAX = 10;

  /** 답에서 관리자에게 테스트 · 확인을 맡기는 말 (없으면 null) */
  static askedAdmin(answer: string): string | null {
    for (const pattern of ModaCheck.ASKS_ADMIN) {
      const found = pattern.exec(answer);
      if (found) return found[0];
    }
    return null;
  }

  /**
   * 3단계 대표 확인의 판정: result-accept의 JSON (ChatReview.parse) 위에 서버 규칙 둘 —
   * 확인하지 못했다고 적은 조건은 떨어진 조건이고, 회차의 답이 관리자에게 테스트를 맡기면 떨어진다. 조건을 하나도 보지 않았으면 떨어진다
   */
  static acceptOf(text: string, answer: string): ChatReviewVerdict {
    const parsed = ChatReview.parse(text);
    const checklist = parsed.checklist.map((line) =>
      line.ok && ModaCheck.UNVERIFIED.test(`${line.item} ${line.note}`)
        ? { ...line, ok: false, score: line.score === null ? null : Math.min(line.score, 2) }
        : line,
    );
    const unmet = checklist
      .filter((line) => !line.ok)
      .map((line) => ModaCheck.cut(`${line.item}${line.note ? `: ${line.note}` : ''}`));
    const asked = ModaCheck.askedAdmin(answer);
    const extra = [
      ...(asked
        ? [
            `답이 관리자에게 테스트를 맡김("${asked}"): 시스템이 확인하게 바꾸고 답에서 그 부탁을 뺀다`,
          ]
        : []),
      ...(parsed.verdict !== ChatReview.UNKNOWN && checklist.length === 0
        ? ['완료 조건을 하나씩 확인하지 않음']
        : []),
    ];
    const failed = unmet.length > 0 || extra.length > 0;
    if (parsed.verdict === ChatReview.UNKNOWN || (!failed && parsed.verdict === ChatReview.PASS))
      return { ...parsed, checklist, fixes: [...parsed.fixes, ...extra] };
    const fixes = [...new Set([...parsed.fixes, ...extra, ...(parsed.fixes.length ? [] : unmet)])];
    return {
      ...parsed,
      verdict: parsed.verdict === ChatReview.REJECT ? ChatReview.REJECT : ChatReview.FIX,
      checklist,
      fixes: fixes.slice(0, ModaCheck.NOTES_MAX),
    };
  }

  /** 지시문 틀 result-accept의 1 · 2단계 자리 */
  static acceptFields(
    qa: readonly string[],
    review: ChatReviewVerdict | null,
    afterDeploy: readonly string[] = [],
  ) {
    return {
      checks: qa.length > 0 ? qa.map((q) => `- ${q}`).join('\n') : '- 모두 통과',
      afterDeploy: afterDeploy.length > 0 ? afterDeploy.map((a) => `- ${a}`).join('\n') : null,
      review: review
        ? [
            `- 판정: ${ChatReview.line(review)}`,
            ...review.checklist.map(
              (l) => `- ${l.ok ? '채움' : '못 채움'} · ${l.item}${l.note ? ` (${l.note})` : ''}`,
            ),
          ].join('\n')
        : null,
    };
  }

  private static cut(text: string): string {
    return text.trim().slice(0, ModaCheck.NOTE_MAX);
  }
}
