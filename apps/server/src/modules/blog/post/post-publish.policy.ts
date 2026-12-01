import { type Actor, ApprovedActor, DomainEvent, Forbidden } from '../../platform';
import type { PostRow } from '../blog.tables';

// 결재한 공개의 요청자와 결과 이벤트 (Post.publishApproved와 PostService.publishApproved가 쓴다).
// 결과를 기록하지 않고 돌려주므로, 같은 결재가 다시 오면 앞서 남긴 결과를 그대로 다시 낸다 (sameResult).
// 이 결과는 공개 · 블로그 메뉴의 호 발행(2차 6단계)이 함께 쓴다.
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 결재 결과 규칙 한 곳
export class PostPublish {
  /** 결재로 맡기는 공개 (task.approvals.action) */
  static readonly ACTION = 'blog.post.publish';
  /** 대상이 없어 결재한 공개를 하지 못했을 때의 이유 */
  static readonly NO_POST = '없는 글이라 공개하지 않았어요';
  private static readonly FAILED = 'blog.post.publish_failed';

  /**
   * 결재한 대로 공개할 수 없는 이유 (없으면 null). 공개 범위를 바꿔도 버전이 오르므로 사람이 먼저 공개했으면 바뀐 글이다.
   * 앱에 넣지 않은 글은 공개하지 않는다 (스토어 1단계)
   */
  static problemOf(
    post: Readonly<Pick<PostRow, 'deleted_at' | 'status' | 'app_id'>>,
    version: number,
    targetVersion: number,
  ): string | null {
    if (post.deleted_at) return '휴지통에 있는 글이라 공개하지 않았어요';
    if (version !== targetVersion)
      return `승인 요청 뒤 바뀐 글이라 공개하지 않았어요 (요청 때 버전 ${targetVersion}, 지금 ${version})`;
    if (post.status === 'published') return '이미 공개된 글이에요';
    if (post.app_id === null) return '앱에 넣지 않은 글이라 공개하지 않았어요';
    return null;
  }

  /**
   * 승인 뒤 글만 바뀌어 막혔을 때 다시 승인받을 버전 (2026-12-01): 아직 임시 글이고 앱에 든 글만. 휴지통 · 앱 밖은 다시 올려도
   * 공개할 수 없고, 사람이 공개 · 링크 공개로 바꾼 글은 사람이 정한 것이라 null.
   * task가 실패로 끝내지 않고 이 버전으로 승인 카드를 다시 올린다
   */
  /** 결재한 대로 공개할 수 없으면 실패 결과 (없으면 null). 임시 글이 바뀐 것이면 다시 승인받을 버전을 싣는다 */
  static refusalOf(
    post: Readonly<Pick<PostRow, 'id' | 'space_id' | 'deleted_at' | 'status' | 'app_id'>>,
    approvalId: string,
    version: number,
    targetVersion: number,
  ): DomainEvent | null {
    const problem = PostPublish.problemOf(post, version, targetVersion);
    if (problem === null) return null;
    const again = PostPublish.retargetOf(post, version, targetVersion);
    return PostPublish.failed(post.space_id, post.id, approvalId, problem, again);
  }

  private static retargetOf(
    post: Readonly<Pick<PostRow, 'deleted_at' | 'status' | 'app_id'>>,
    version: number,
    targetVersion: number,
  ): number | null {
    if (version === targetVersion || post.deleted_at || post.status !== 'draft') return null;
    return post.app_id === null ? null : version;
  }

  /** 결재로 공개하는 요청자의 결재 id. 그 밖의 요청자(주인도)와 다른 동작의 결재는 이 길로 오지 못한다 */
  static approvalOf(by: Actor, action = PostPublish.ACTION): string {
    if (by instanceof ApprovedActor && by.action === action) return by.approvalId;
    throw new Forbidden('publish', '승인한 공개만 할 수 있어요');
  }

  /** 결재한 공개의 실패 결과. 글을 찾지 못해도 작업은 끝나야 해서 글 없이 만든다. currentVersion이 있으면 task가 다시 승인을 올린다 */
  static failed(
    spaceId: string,
    postId: string,
    approvalId: string,
    error: string,
    currentVersion: number | null = null,
  ): DomainEvent {
    return new DomainEvent(PostPublish.FAILED, 1, spaceId, {
      postId,
      approvalId,
      outcome: 'failed',
      error,
      ...(currentVersion === null ? {} : { currentVersion }),
    });
  }

  /** 앞서 낸 결과 그대로 (같은 결재가 다시 왔을 때). before는 그 이벤트의 toJSON() */
  static sameResult(spaceId: string, before: Readonly<Record<string, unknown>>): DomainEvent {
    return new DomainEvent(
      String(before.name),
      Number(before.v),
      spaceId,
      before.data as Readonly<Record<string, unknown>>,
    );
  }
}
