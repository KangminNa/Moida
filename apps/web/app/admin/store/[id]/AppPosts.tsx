'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { formatDate } from '../../../_blog/format';
import { POST_STATUS_LABELS } from '../../../_blog/labels';
import type { AdminApp, AdminPostList, BulkPostsResult } from '../../../_blog/types';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { useLiveValue } from '../../../_lib/use-live';
import { readPages } from '../../../_task/live';

const POST_TOPICS = ['blog.post.*'];

function mergePages(before: AdminPostList, more: AdminPostList): AdminPostList {
  return { ...more, posts: [...before.posts, ...more.posts] };
}

/** 한꺼번에의 결과 한 줄: 된 수와 막힌 수 */
function bulkLine(action: 'publish' | 'trash', r: BulkPostsResult): string {
  const verb = action === 'publish' ? '공개' : '휴지통으로';
  return r.failed.length > 0
    ? `${r.done.length}개 ${verb} · ${r.failed.length}개는 못 함`
    : `${r.done.length}개 ${verb}`;
}

// 앱 관리 › 글 (스토어 1-5): 이 앱에 든 글을 고친 순서로 (비공개 · 공개 · 링크 공개). 누르면 편집기.
// 새 글은 이 앱에 넣어 편집기를 연다 (?app=). 다른 앱으로 옮기기 · 빼기는 편집기의 발행 창에서.
// 글은 공개 · 비공개뿐 (2026-12-01): "비공개만"으로 거르고 골라 한꺼번에 [공개] · [휴지통] (누른 것이 곧 승인)
export function AppPosts({ app }: { app: AdminApp }) {
  /** 읽어 둔 쪽 수. "더 보기"로 는다 */
  const pages = useRef(1);
  const [onlyPrivate, setOnlyPrivate] = useState(false);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState<BulkPostsResult['failed']>([]);
  const bulk = useAction();
  const status = onlyPrivate ? '&status=draft' : '';
  const path = `/api/posts?app=${encodeURIComponent(app.slug)}${status}`;
  const posts = useLiveValue(
    `app-posts:${app.slug}:${onlyPrivate ? 'draft' : 'all'}`,
    () => readPages(path, pages.current, mergePages),
    POST_TOPICS,
  );
  const list = posts.data?.posts ?? null;
  const drafts = list?.filter((p) => p.status === 'draft') ?? [];

  function toggle(id: string) {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  }

  async function run(action: 'publish' | 'trash') {
    const ids = [...picked];
    if (action === 'trash' && !window.confirm(`고른 글 ${ids.length}개를 휴지통으로 보낼까요?`))
      return;
    const reply = await bulk.run(
      action,
      () => api<BulkPostsResult>('POST', '/api/posts/bulk', { ids, action }),
      { done: (r) => bulkLine(action, r), reload: posts.reload },
    );
    if (!reply?.ok) return;
    setFailed(reply.data.failed);
    setPicked(new Set(reply.data.failed.map((f) => f.id)));
  }

  const titleOf = (id: string) => list?.find((p) => p.id === id)?.title || '제목 없음';

  return (
    <section className="stack" aria-label="이 앱의 글">
      <div className="row">
        <b>이 앱의 글</b>
        <label className="check">
          <input
            type="checkbox"
            checked={onlyPrivate}
            onChange={(e) => {
              pages.current = 1;
              setPicked(new Set());
              setOnlyPrivate(e.target.checked);
            }}
          />
          비공개만
        </label>
        <Link className="cta small" href={`/admin/posts/new?app=${app.id}`}>
          새 글
        </Link>
      </div>
      {drafts.length > 0 && (
        <div className="row">
          <button
            type="button"
            className="ghost"
            onClick={() =>
              setPicked(
                picked.size === drafts.length ? new Set() : new Set(drafts.map((p) => p.id)),
              )
            }
          >
            {picked.size === drafts.length
              ? '고르기 풀기'
              : `비공개 ${drafts.length}개 모두 고르기`}
          </button>
          <button
            type="button"
            className="cta small"
            disabled={picked.size === 0 || bulk.busy !== null}
            onClick={() => void run('publish')}
          >
            {picked.size > 0 ? `${picked.size}개 공개` : '공개'}
          </button>
          <button
            type="button"
            className="ghost danger"
            disabled={picked.size === 0 || bulk.busy !== null}
            onClick={() => void run('trash')}
          >
            휴지통
          </button>
        </div>
      )}
      {bulk.problem && <p className="error">{bulk.problem}</p>}
      {failed.length > 0 && (
        <ul className="note" aria-label="못 한 글">
          {failed.map((f) => (
            <li key={f.id}>
              {titleOf(f.id)}: {f.error}
            </li>
          ))}
        </ul>
      )}
      {posts.error && <p className="error">{posts.error}</p>}
      {list === null ? (
        !posts.error && <p className="label-mono loading">불러오는 중…</p>
      ) : list.length === 0 ? (
        <p className="rows-empty">
          {onlyPrivate ? '비공개 글 없음' : '이 앱의 글 없음 · 보관함 › 글에서 앱으로 옮길 수 있음'}
        </p>
      ) : (
        <ul className="list">
          {list.map((p) => (
            <li key={p.id} className="list-cell">
              {p.status === 'draft' && (
                <input
                  type="checkbox"
                  aria-label={`${p.title || '제목 없음'} 고르기`}
                  checked={picked.has(p.id)}
                  onChange={() => toggle(p.id)}
                />
              )}
              <Link className="item-main" href={`/admin/posts/${p.id}`}>
                <b>{p.title || '제목 없음'}</b>
                <small>
                  {POST_STATUS_LABELS[p.status]} · {formatDate(p.updatedAt)}
                </small>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {posts.data?.next && (
        <button
          type="button"
          className="ghost"
          onClick={() => {
            pages.current += 1;
            void posts.reload();
          }}
        >
          더 보기
        </button>
      )}
    </section>
  );
}
