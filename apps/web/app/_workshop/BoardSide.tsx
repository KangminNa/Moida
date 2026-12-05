import Link from 'next/link';
import { when } from '../_task/labels';
import { CommentsBox } from './CommentsBox';
import { BY_LABELS, engineLabel, ITEM_KIND_LABELS, reviewLabel } from './labels';
import type { Comment, Item, Room } from './types';

// 보드의 옆 칸 (F안): 고른 결과물의 버전 · 마지막 버전의 내력 · 그 버전의 댓글, 여는 단추.
// 아무것도 고르지 않았으면 쓰는 법과 작업 전체의 댓글
export function BoardSide({
  room,
  item,
  comments,
  href,
  canComment,
  canUpload,
  mayResolve,
  reload,
}: {
  room: Room;
  item: Item | null;
  /** 작업의 댓글 모두 */
  comments: readonly Comment[];
  /** 고른 결과물을 여는 주소 */
  href: string | null;
  canComment: boolean;
  canUpload: boolean;
  mayResolve: (comment: Comment) => boolean;
  reload: () => unknown;
}) {
  if (!item || !href)
    return (
      <aside className="board-side" aria-label="작업 전체">
        <p className="board-tip">
          프레임을 누르면 버전과 댓글이 여기 보여요. 두 번 누르면 열어요.
          {canUpload &&
            ' 그림은 복사한 뒤 붙여넣기(⌘V · Ctrl+V), 파일은 끌어 놓기. 프레임 위에 놓으면 그 결과물의 새 버전이 돼요.'}
        </p>
        <CommentsBox
          roomId={room.id}
          comments={comments.filter((c) => c.itemVersionId === null)}
          itemVersionId={null}
          canComment={canComment}
          mayResolve={mayResolve}
          reload={reload}
        />
      </aside>
    );
  const latest = item.versions[0];
  const review = latest ? reviewLabel(latest.review) : null;
  return (
    <aside className="board-side" aria-label={item.title}>
      <h3>
        {item.title} <span className="pill">{ITEM_KIND_LABELS[item.kind]}</span>
      </h3>
      <div className="board-vers">
        {item.versions.map((v) => (
          <span key={v.id} className={v === latest ? 'board-ver is-on' : 'board-ver'}>
            v{v.n}
          </span>
        ))}
      </div>
      {latest && (
        <p className="board-meta">
          v{latest.n} · {BY_LABELS[latest.byKind]}
          {latest.engine ? ` (${engineLabel(latest.engine)})` : ''} · {when(latest.createdAt)}
          {latest.note ? ` · ${latest.note}` : ''}
          {review ? ` · ${review}` : ''}
        </p>
      )}
      <Link className="cta small" href={href}>
        {item.kind === 'post' ? '편집기 열기' : '열기'}
      </Link>
      {latest && (
        <CommentsBox
          roomId={room.id}
          comments={comments.filter((c) => c.itemVersionId === latest.id)}
          itemVersionId={latest.id}
          canComment={canComment}
          mayResolve={mayResolve}
          reload={reload}
        />
      )}
    </aside>
  );
}
