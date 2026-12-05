'use client';

import { type FormEvent, useState } from 'react';
import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { when } from '../_task/labels';
import { type Anchor, anchorOf } from './comment-anchor';
import { BY_LABELS } from './labels';
import type { Comment } from './types';

/** 댓글 길이 (서버 CommentInput과 같다) */
const BODY_MAX = 2000;

// 댓글 (docs/작업장.md 12.5): 작업 전체나 버전 하나에. 지우지 않고 끝냄만 (끝낸 것은 접어 둔다).
// 쓰기는 comment 이상, 끝내기는 관리자 · edit 이상 · 쓴 사람 (서버 RoomSeat가 다시 본다)
export function CommentsBox({
  roomId,
  comments,
  itemVersionId,
  canComment,
  mayResolve,
  reload,
  anchor = null,
  onAnchorClear,
  pinNo,
}: {
  roomId: string;
  /** 이 자리의 댓글 (작업 전체면 itemVersionId가 null인 것, 결과물이면 그 버전들의 것) */
  comments: readonly Comment[];
  /** 새 댓글이 붙을 버전. 작업 전체면 null */
  itemVersionId: string | null;
  canComment: boolean;
  mayResolve: (comment: Comment) => boolean;
  reload: () => unknown;
  /** 새 댓글이 붙을 자리 (핀 · 인용, W2b). 없으면 자리 없는 댓글 */
  anchor?: Anchor | null;
  onAnchorClear?: () => void;
  /** 핀 댓글의 번호 (화면의 점과 같다) */
  pinNo?: (comment: Comment) => number | null;
}) {
  const write = useAction();
  const resolve = useAction();
  const [body, setBody] = useState('');
  const open = comments.filter((c) => !c.resolved);
  const closed = comments.filter((c) => c.resolved);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const reply = await write.run(
      'comment',
      () =>
        api('POST', `/api/rooms/${roomId}/comments`, {
          body: body.trim(),
          itemVersionId,
          anchor: anchor ?? undefined,
        }),
      { done: '댓글 남김', reload },
    );
    if (!reply?.ok) return;
    setBody('');
    onAnchorClear?.();
  }

  function toggle(c: Comment) {
    void resolve.run(
      c.id,
      () =>
        api('PATCH', `/api/room-comments/${c.id}`, { resolved: !c.resolved, version: c.version }),
      { done: c.resolved ? '댓글 다시 엶' : '댓글 끝냄', reload },
    );
  }

  const line = (c: Comment) => {
    const at = anchorOf(c.anchor);
    const no = pinNo?.(c) ?? null;
    return (
      <li key={c.id} className="list-cell">
        <div className="item-main">
          <small>
            {no !== null && <span className="pin inline">{no}</span>}
            {BY_LABELS[c.byKind]}
            {c.reviewId ? ' · 검토' : ''} · {when(c.createdAt)}
          </small>
          {at && 'quote' in at && <blockquote className="comment-quote">{at.quote}</blockquote>}
          <span className="pre-wrap">{c.body}</span>
        </div>
        {mayResolve(c) && (
          <button
            type="button"
            className="ghost"
            disabled={resolve.busy !== null}
            onClick={() => toggle(c)}
          >
            {c.resolved ? '다시 열기' : '끝내기'}
          </button>
        )}
      </li>
    );
  };

  return (
    <section className="stack" aria-label="댓글">
      <b>댓글 {open.length > 0 && open.length}</b>
      {open.length === 0 ? (
        <p className="rows-empty">열린 댓글 없음</p>
      ) : (
        <ul className="list">{open.map(line)}</ul>
      )}
      {resolve.problem && <p className="error">{resolve.problem}</p>}
      {closed.length > 0 && (
        <details>
          <summary className="note">끝낸 댓글 {closed.length}개</summary>
          <ul className="list">{closed.map(line)}</ul>
        </details>
      )}
      {canComment && (
        <form className="stack" onSubmit={submit} aria-label="댓글 쓰기">
          {anchor && (
            <div className="row note">
              {'quote' in anchor ? (
                <blockquote className="comment-quote">{anchor.quote}</blockquote>
              ) : (
                <span>
                  <span className="pin inline pending">+</span> 고른 자리에 남김
                </span>
              )}
              <button type="button" className="ghost small" onClick={onAnchorClear}>
                자리 빼기
              </button>
            </div>
          )}
          <textarea
            className="input"
            rows={2}
            value={body}
            maxLength={BODY_MAX}
            placeholder={itemVersionId ? '이 버전에 댓글' : '작업에 댓글'}
            aria-label="댓글"
            onChange={(e) => setBody(e.target.value)}
          />
          {write.problem && <p className="error">{write.problem}</p>}
          <div className="row">
            <button
              type="submit"
              className="cta small"
              disabled={write.busy !== null || !body.trim()}
            >
              {write.busy ? '남기는 중' : '댓글 남기기'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
