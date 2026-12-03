import { Approval } from './approval';

/** 그 줄에 이미 있는 공개 결재 하나 (상태 · 대상 버전) */
type PublishSeen = { target_id: string; status: string; target_version: number };

// 서버가 올리는 앱 표 줄(글) 공개 결재 (2026-12-01 글 공개 → 2026-12-02 Moida 2 S5c 블로그 → 앱): 대화의 일이 가라앉았는데
// 그 대화의 일이 만든 공개하는 표의 임시 줄(platform Lookups 'task-rows')에 공개 결재가 없으면 서버가 올려 결과 카드에 싣는다.
// AI가 결재 요청을 빠뜨려도 관리자는 [공개]만 누른다. 실행은 늘 승인 뒤라 원칙 7 그대로.
// 작업에 묶지 않는다 (앱 화면 공개와 같다): 줄을 만든 작업은 이미 끝났을 수 있다. 대상 버전은 줄의 revision(Lookups
// 'task-row-revisions', 내용이 바뀔 때마다 DB가 올린다): 관리자가 그 버전을 한 번 정했으면(승인 · 반려 · 수정 요청) 다시 묻지 않고,
// 고쳐 버전이 오르면 새 버전으로 다시 묻는다 (docs/운영.md 8.1). 옛 버전의 승인은 community가 실행하지 않는다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 결재 만들기 한 곳
export class RowApproval {
  static readonly ACTION = 'app.row.publish';
  /** Lookups task-rows의 값 "제목 (표 이름)"에서 떼는 꼬리 */
  private static readonly TABLE_TAIL = / \(표 [a-z0-9_]+\)$/;

  /** 결재를 올릴 줄과 그 버전: 지금 버전에 취소 말고 결재가 하나도 없는 줄 (버전을 모르면 1) */
  static due(
    drafts: ReadonlyMap<string, string>,
    revisions: ReadonlyMap<string, string>,
    seen: readonly PublishSeen[],
  ): { rowId: string; revision: number }[] {
    return [...drafts.keys()]
      .map((rowId) => ({ rowId, revision: Number(revisions.get(rowId) ?? 1) || 1 }))
      .filter(
        ({ rowId, revision }) =>
          !seen.some(
            (s) =>
              s.target_id === rowId &&
              s.target_version >= revision &&
              s.status !== Approval.CANCELLED,
          ),
      );
  }

  /** 그 대화의 결과 카드에 실릴 줄 공개 결재 (대상 app_row · 줄의 버전, 메모는 줄 제목) */
  static forChat(
    chat: { id: string; spaceId: string; partnerId: string },
    target: { rowId: string; label: string | undefined; revision: number },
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
        target_version: target.revision,
        note: `${title} 공개`.slice(0, 4000),
        chat_id: chat.id,
      },
      now,
    );
  }
}
