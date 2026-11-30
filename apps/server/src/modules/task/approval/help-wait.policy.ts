// 같이 하기 (2026-11-30, browser-tabs): 사이트 일이 막혀 사람을 기다리는 결재(browser.site.help). 대화 카드에 바로 뜨고(IMMEDIATE),
//   "이어서 하기"(수정 요청) → 같은 작업이 관리자의 말과 함께 다시 대기열로 (대표가 reply_worker로 대화의 말을 전해도 같다)
//   "내가 마칠게요"(승인) → browser-tabs가 결과를 알려 작업이 끝난다
//   반려 · 30분 기한(DecisionLapseJob) → 작업이 실패로 끝난다 (사람이 하지 않은 일이라 취소가 아니라 실패)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 규칙 한 곳. Approval · ApprovalService · LeadTalkService가 쓴다
export class HelpWait {
  static readonly ACTION = 'browser.site.help';
  /** 답을 기다리는 시간 */
  static readonly MS = 30 * 60_000;
  static readonly LAPSED = '30분 동안 답이 없어 같이 하기를 멈췄어요';
  static readonly RELAYED = '대화에서 전한 관리자의 말: ';

  /** 결재가 생길 때의 기한 */
  static until(now: Date): Date {
    return new Date(now.getTime() + HelpWait.MS);
  }
}
