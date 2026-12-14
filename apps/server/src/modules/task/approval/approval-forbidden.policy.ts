import { RuleViolation } from '../../platform';

// 승인 요청에서 서버가 받지 않는 것. 금지 (2026-12-14, 원칙 7): 지우기 · 보내기 · 결제는 승인 요청 자체를 서버가 받지 않는다.
// 동작 이름의 끝 마디로 본다 (blog.post.delete · mail.list.send · shop.order.pay). 사람의 승인으로도 열리지 않는다:
// 그런 일은 관리자가 그 서비스에서 직접 한다. 저장소 지우기는 처음부터 길이 없다 (code-github)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 규칙 한 곳. Approval.request가 쓴다
export class ApprovalForbidden {
  static readonly VERBS: readonly string[] = ['delete', 'remove', 'send', 'pay', 'purchase'];
  private static readonly NOTE_MAX = 4000;

  /** 요청 · 결정의 메모: 길면 422 */
  static note(note: string | null): string | null {
    if (note !== null && note.length > ApprovalForbidden.NOTE_MAX)
      throw new RuleViolation(`메모는 ${ApprovalForbidden.NOTE_MAX}자까지예요`);
    return note;
  }

  /** 금지한 동작이면 422 */
  static assert(action: string): void {
    const verb = action.slice(action.lastIndexOf('.') + 1);
    if (ApprovalForbidden.VERBS.includes(verb))
      throw new RuleViolation(
        `지우기 · 보내기 · 결제는 승인 요청을 받지 않아요 (${action}). 관리자가 그 서비스에서 직접 해요`,
      );
  }
}
