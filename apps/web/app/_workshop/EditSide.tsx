'use client';

import { useState } from 'react';
import { when } from '../_task/labels';
import { BriefPanel } from './BriefPanel';
import { CommentsBox } from './CommentsBox';
import { BY_LABELS, engineLabel } from './labels';
import type { Comment, Item, Room } from './types';

type Tab = 'versions' | 'comments' | 'brief';
const TABS: Readonly<Record<Tab, string>> = { versions: '버전', comments: '댓글', brief: '기억' };

// 글 편집 화면의 옆 칸 (F안): 버전(누가 · 언제 · 바꾼 것) · 마지막 버전의 댓글 · 작업 기억.
// 편집기와 나란히 두고 폰 폭에서는 아래로 내린다
export function EditSide({
  room,
  item,
  comments,
  canComment,
  mayResolve,
  live,
  reload,
}: {
  room: Room;
  item: Item;
  /** 이 결과물의 버전에 단 댓글 */
  comments: readonly Comment[];
  canComment: boolean;
  mayResolve: (comment: Comment) => boolean;
  live: boolean;
  reload: () => unknown;
}) {
  const [tab, setTab] = useState<Tab>('versions');
  const latest = item.versions[0];
  return (
    <aside className="edit-side" aria-label="버전 · 댓글 · 기억">
      <nav className="chips" aria-label="옆 칸">
        {(Object.keys(TABS) as Tab[]).map((t) => (
          <button
            key={t}
            type="button"
            className="chip"
            aria-pressed={tab === t}
            onClick={() => setTab(t)}
          >
            {TABS[t]}
          </button>
        ))}
      </nav>
      {tab === 'versions' && (
        <ol className="edit-vers">
          {item.versions.map((v) => (
            <li key={v.id}>
              <b>
                v{v.n} · {BY_LABELS[v.byKind]}
                {v.byKind === 'agent' && <span className="board-ai">AI</span>}
              </b>
              <small>
                {when(v.createdAt)}
                {v.engine ? ` · ${engineLabel(v.engine)}` : ''}
                {v.note ? ` · ${v.note}` : ''}
              </small>
            </li>
          ))}
        </ol>
      )}
      {tab === 'comments' && latest && (
        <CommentsBox
          roomId={room.id}
          comments={comments.filter((c) => c.itemVersionId === latest.id)}
          itemVersionId={latest.id}
          canComment={canComment}
          mayResolve={mayResolve}
          reload={reload}
        />
      )}
      {tab === 'brief' && <BriefPanel roomId={room.id} live={live} />}
    </aside>
  );
}
