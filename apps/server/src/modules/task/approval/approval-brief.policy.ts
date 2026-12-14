import type { ApprovalRow } from '../task.tables';
import type { ApprovalBriefLines } from './approval.view';
import BRIEFS from './approval-briefs.json';

// 승인 카드의 네 줄 (2026-12-14, 사용자 "뭘 승인해달라는지도 모르겠고, 무슨 작업을 하고 있는지도 모르겠어").
// 무엇을 · 승인하면 · 반려하면은 서버가 동작마다 정한 틀(approval-briefs.json)로 만든다: AI가 쓴 요약을 보이지 않는다.
// 같은 동작이라도 대상 종류로 뜻이 다르면 "<동작>:<대상 종류>" 줄이 먼저다 (누르기 계획). 틀이 없는 동작은 default.
// 왜는 요청한 쪽의 메모(request_approval의 note, 서버가 여는 승인은 서버의 글). 정한 뒤의 메모는 결정한 사람의 말이라 싣지 않는다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 규칙 한 곳. ApprovalQuery · Approval · ChatQuery가 쓴다
export class ApprovalBrief {
  private static readonly LINES: Readonly<
    Record<string, { what: string; approve: string; reject: string }>
  > = BRIEFS;
  private static readonly DEFAULT = BRIEFS.default;

  static of(
    row: Pick<ApprovalRow, 'action' | 'target_kind' | 'note' | 'status'>,
  ): ApprovalBriefLines {
    const lines =
      ApprovalBrief.LINES[`${row.action}:${row.target_kind}`] ??
      ApprovalBrief.LINES[row.action] ??
      ApprovalBrief.DEFAULT;
    const note = row.note?.trim() ?? '';
    return {
      what: lines.what,
      onApprove: lines.approve,
      onReject: lines.reject,
      why: row.status === 'pending' && note !== '' ? note : null,
    };
  }
}
