'use client';

import { useState } from 'react';
import { api, uploadFile } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { when } from '../_task/labels';
import { CommentsBox } from './CommentsBox';
import { FilePick } from './FilePick';
import { BY_LABELS, ITEM_KIND_LABELS } from './labels';
import { useItem } from './live';
import { type PostDraft, PostForm } from './PostForm';
import type { Comment, Room } from './types';
import { VersionView } from './VersionView';

const CONFLICT = '그사이 새 버전이 생겼어요. 최신 버전을 다시 읽었어요';

// 결과물 하나 (docs/작업장.md 12.5): 버전 목록(새것부터)과 고른 버전의 내용 · 댓글. 글은 고쳐 저장하면 새 버전,
// 파일 · 시안은 새 파일을 올리면 새 버전. 버전은 쌓이기만 한다
export function ItemDetail({
  room,
  itemId,
  comments,
  canWrite,
  canComment,
  mayResolve,
  live,
  reloadBoard,
}: {
  room: Room;
  itemId: string;
  /** 작업의 댓글 모두 (이 결과물의 버전 것만 골라 보인다) */
  comments: readonly Comment[];
  canWrite: boolean;
  canComment: boolean;
  mayResolve: (comment: Comment) => boolean;
  live: boolean;
  reloadBoard: () => unknown;
}) {
  const item = useItem(itemId, live);
  const save = useAction();
  const [picked, setPicked] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const it = item.data;
  if (!it)
    return item.error ? (
      <p className="error">{item.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  const latest = it.versions[0];
  const shown = it.versions.find((v) => v.id === picked) ?? latest;
  const ids = new Set(it.versions.map((v) => v.id));
  const mine = comments.filter((c) => c.itemVersionId !== null && ids.has(c.itemVersionId));
  const writable = canWrite && !room.archived;
  const reload = () => Promise.all([item.reload(), reloadBoard()]);

  async function write(draft: PostDraft): Promise<boolean> {
    if (!it) return false;
    const reply = await save.run(
      'write',
      () =>
        api('POST', `/api/room-items/${itemId}/versions`, {
          version: it.version,
          body: draft.body,
          title: draft.title,
          note: draft.note,
        }),
      { done: '새 버전 저장', reload, conflict: CONFLICT },
    );
    if (reply?.ok) {
      setEditing(false);
      setPicked(null);
    }
    return !!reply?.ok;
  }

  function upload(file: File) {
    const q = new URLSearchParams({ name: file.name, itemId });
    void save.run(
      'upload',
      () => uploadFile(`/api/rooms/${room.id}/files?${q}`, file, 'application/octet-stream'),
      { done: '새 버전 올림', reload },
    );
    setPicked(null);
  }

  return (
    <article className="panel stack" aria-label={it.title}>
      <header className="room-head">
        <div className="item-main">
          <b>
            {it.title} <span className="pill">{ITEM_KIND_LABELS[it.kind]}</span>
          </b>
          <small>
            버전 {latest?.n ?? 0}개 · 처음 {BY_LABELS[it.byKind]} · {when(it.createdAt)}
          </small>
        </div>
        {writable && !editing && (
          <div className="row">
            {it.kind === 'post' ? (
              <button type="button" className="ghost" onClick={() => setEditing(true)}>
                편집
              </button>
            ) : (
              <FilePick
                kind={room.kind}
                label="새 버전 올리기"
                busy={save.busy !== null}
                onPick={upload}
              />
            )}
          </div>
        )}
      </header>
      {editing && latest && (
        <PostForm
          start={{ title: it.title, body: latest.body ?? '' }}
          withNote
          busy={save.busy !== null}
          problem={save.problem}
          onSubmit={write}
          onClose={() => {
            save.clear();
            setEditing(false);
          }}
        />
      )}
      {!editing && save.problem && <p className="error">{save.problem}</p>}
      <div className="row">
        {it.versions.map((v) => (
          <button
            key={v.id}
            type="button"
            className="chip"
            aria-pressed={v.id === shown?.id}
            title={[BY_LABELS[v.byKind], v.note, when(v.createdAt)].filter(Boolean).join(' · ')}
            onClick={() => setPicked(v.id)}
          >
            v{v.n}
          </button>
        ))}
      </div>
      {shown && (
        <>
          <small className="note">
            v{shown.n} · {BY_LABELS[shown.byKind]}
            {shown.engine ? ` (${shown.engine})` : ''} · {when(shown.createdAt)}
            {shown.note ? ` · ${shown.note}` : ''}
          </small>
          <VersionView version={shown} title={it.title} />
          <CommentsBox
            roomId={room.id}
            comments={mine.filter((c) => c.itemVersionId === shown.id)}
            itemVersionId={shown.id}
            canComment={canComment && !room.archived}
            mayResolve={mayResolve}
            reload={reloadBoard}
          />
        </>
      )}
    </article>
  );
}
