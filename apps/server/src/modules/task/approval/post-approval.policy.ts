import { Approval } from './approval';

/** 그 글에 이미 있는 공개 결재 하나 (대상 버전 · 상태) */
type PublishSeen = { target_id: string; target_version: number | null; status: string };

// 서버가 올리는 글 공개 결재 (2026-12-01, 기획서 결정 "블로그 글은 공개 · 비공개뿐"): 대화의 일이 가라앉았는데
// 그 대화의 일이 만든 비공개 글에 공개 결재가 없으면 서버가 그 글의 지금 버전으로 올려 결과 카드에 싣는다.
// AI가 결재 요청을 빠뜨려도 관리자는 [공개]만 누른다. 실행은 늘 승인 뒤라 원칙 7 그대로.
// 작업에 묶지 않는다 (앱 화면 공개와 같다): 글을 만든 작업은 이미 끝났을 수 있다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 결재 만들기 한 곳
export class PostApproval {
  static readonly ACTION = 'blog.post.publish';
  /** Lookups task-drafts의 값 "제목 (버전 n)"에서 떼는 꼬리 */
  private static readonly VERSION_TAIL = / \(버전 \d+\)$/;

  /**
   * 결재를 올릴 글: 기다리는 결재가 없고, 지금 버전(Lookups post-version의 값)에 취소 말고 정한 결재
   * (승인 · 반려 · 수정 요청)도 없는 글. 관리자가 그 버전을 반려했으면 다시 묻지 않는다 (AI가 고쳐 버전이 오르면 다시 묻는다)
   */
  static due(
    versions: ReadonlyMap<string, string>,
    seen: readonly PublishSeen[],
  ): { postId: string; version: number }[] {
    const out: { postId: string; version: number }[] = [];
    for (const [postId, raw] of versions) {
      const version = Number(raw);
      const mine = seen.filter((s) => s.target_id === postId);
      if (mine.some((s) => s.status === Approval.PENDING)) continue;
      if (mine.some((s) => s.status !== Approval.CANCELLED && s.target_version === version))
        continue;
      out.push({ postId, version });
    }
    return out;
  }

  /** 그 대화의 결과 카드에 실릴 글 공개 결재 (대상 post · 판 = 글의 버전, 메모는 글 제목) */
  static forChat(
    chat: { id: string; spaceId: string; partnerId: string },
    target: { postId: string; version: number; label: string | undefined },
    now: Date,
  ): Approval {
    const title = (target.label ?? '').replace(PostApproval.VERSION_TAIL, '') || '제목 없음';
    return Approval.open(
      {
        space_id: chat.spaceId,
        task_id: null,
        agent_id: chat.partnerId,
        action: PostApproval.ACTION,
        target_kind: 'post',
        target_id: target.postId,
        target_version: target.version,
        note: `${title} 공개`.slice(0, 4000),
        chat_id: chat.id,
      },
      now,
    );
  }
}
