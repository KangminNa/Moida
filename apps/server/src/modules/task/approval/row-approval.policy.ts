import { Approval } from './approval';

/** 그 줄에 이미 있는 공개 결재 하나 (상태) */
type PublishSeen = { target_id: string; status: string };

// 서버가 올리는 앱 표 줄(글) 공개 결재 (2026-12-01 글 공개 → 2026-12-02 Moida 2 S5c 블로그 → 앱): 대화의 일이 가라앉았는데
// 그 대화의 일이 만든 공개하는 표의 임시 줄(platform Lookups 'task-rows')에 공개 결재가 없으면 서버가 올려 결과 카드에 싣는다.
// AI가 결재 요청을 빠뜨려도 관리자는 [공개]만 누른다. 실행은 늘 승인 뒤라 원칙 7 그대로.
// 작업에 묶지 않는다 (앱 화면 공개와 같다): 줄을 만든 작업은 이미 끝났을 수 있다. 줄에는 버전이 없어 판은 1이다:
// 관리자가 한 번 정한(승인 · 반려 · 수정 요청) 줄은 다시 묻지 않는다 (고친 줄은 AI가 app_row_publish로 다시 올린다)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 결재 만들기 한 곳
export class RowApproval {
  static readonly ACTION = 'app.row.publish';
  /** Lookups task-rows의 값 "제목 (표 이름)"에서 떼는 꼬리 */
  private static readonly TABLE_TAIL = / \(표 [a-z0-9_]+\)$/;

  /** 결재를 올릴 줄: 취소 말고 결재가 하나도 없는 줄 */
  static due(drafts: ReadonlyMap<string, string>, seen: readonly PublishSeen[]): string[] {
    return [...drafts.keys()].filter(
      (rowId) => !seen.some((s) => s.target_id === rowId && s.status !== Approval.CANCELLED),
    );
  }

  /** 그 대화의 결과 카드에 실릴 줄 공개 결재 (대상 app_row · 판 1, 메모는 줄 제목) */
  static forChat(
    chat: { id: string; spaceId: string; partnerId: string },
    target: { rowId: string; label: string | undefined },
    now: Date,
  ): Approval {
    const title = (target.label ?? '').replace(RowApproval.TABLE_TAIL, '') || '제목 없음';
    return Approval.open(
      {
        space_id: chat.spaceId,
        task_id: null,
        agent_id: chat.partnerId,
        action: RowApproval.ACTION,
        target_kind: 'app_row',
        target_id: target.rowId,
        target_version: 1,
        note: `${title} 공개`.slice(0, 4000),
        chat_id: chat.id,
      },
      now,
    );
  }
}
