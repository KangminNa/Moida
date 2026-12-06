'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import { api, uploadFile } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { when } from '../_task/labels';
import type { CardImage } from './CardForm';
import { CardMaker } from './CardMaker';
import { EditSide } from './EditSide';
import { FilePick } from './FilePick';
import { BY_LABELS, engineLabel, ITEM_KIND_LABELS, reviewLabel } from './labels';
import { useItem } from './live';
import type { Comment, Item, Room, Suggestion } from './types';
import { VersionChecks } from './VersionChecks';
import { VersionCompare } from './VersionCompare';
import { VersionPane } from './VersionPane';

const CONFLICT = '그사이 새 버전이 생겼어요. 최신 버전을 다시 읽었어요';

/** 같이 쓰기 편집기: 글을 열 때만 싣는다 (Tiptap · Yjs 묶음이 크다) */
const CollabEditor = dynamic(() => import('./editor/CollabEditor').then((m) => m.CollabEditor), {
  ssr: false,
  loading: () => <p className="label-mono loading">불러오는 중…</p>,
});

// 결과물 하나 (docs/작업장.md 12.5): 버전 목록(새것부터)과 고른 버전의 내용 · 댓글. 글은 같이 쓰기 편집기에서 버전 저장하면 새 버전 (13장),
// 파일 · 시안은 새 파일을 올리면 새 버전, 카드뉴스는 슬롯을 고쳐 다시 찍으면 새 버전(W4b). 버전은 쌓이기만 한다
export function ItemDetail({
  room,
  itemId,
  comments,
  canWrite,
  canComment,
  mayResolve,
  live,
  who,
  images,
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
  /** 같이 쓰기의 커서에 보일 이름 */
  who: string;
  /** 카드뉴스의 그림 슬롯에 고를 그림 (W4b) */
  images: readonly CardImage[];
  reloadBoard: () => unknown;
}) {
  const item = useItem(itemId, live);
  const save = useAction();
  const decide = useAction();
  const [picked, setPicked] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  /** 비교할 옛 버전 (W2b). 없으면 고른 버전 하나와 그 댓글 */
  const [against, setAgainst] = useState<string | null>(null);
  const it = item.data;
  if (!it)
    return item.error ? (
      <p className="error">{item.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  const latest = it.versions[0];
  const shown = it.versions.find((v) => v.id === picked) ?? latest;
  const base = it.versions.find((v) => v.id === against && v.id !== shown?.id) ?? null;
  const ids = new Set(it.versions.map((v) => v.id));
  const mine = comments.filter((c) => c.itemVersionId !== null && ids.has(c.itemVersionId));
  const writable = canWrite && !room.archived;
  const reload = () => Promise.all([item.reload(), reloadBoard()]);

  /** 같이 쓰기의 버전 저장: 지금 글(md)이 새 버전. 새 버전 번호 (실패면 null) */
  async function write(body: string, note: string): Promise<number | null> {
    if (!it) return null;
    const reply = await save.run(
      'write',
      () =>
        api<Item>('POST', `/api/room-items/${itemId}/versions`, {
          version: it.version,
          body,
          note,
        }),
      { done: '새 버전 저장', reload, conflict: CONFLICT },
    );
    if (!reply?.ok) return null;
    setPicked(null);
    return reply.data.versions[0]?.n ?? null;
  }

  /** AI 제안 닫기 (W3e-1): 받은 · 버린 문단 수를 적는다 */
  function closeSuggestion(s: Suggestion, accepted: number, dropped: number) {
    void decide.run(
      s.id,
      () =>
        api('POST', `/api/room-suggestions/${s.id}/close`, {
          version: s.version,
          accepted,
          dropped,
        }),
      { done: accepted > 0 ? `제안 ${accepted}문단 받음` : '제안 닫음', reload: item.reload },
    );
  }

  /** 제안 모두 받기 (K2b, 19.4): 원래 글이 그대로면 서버가 제안 글 전체를 새 버전으로. 아니면 409로 편집기 안내 */
  function acceptSuggestion(s: Suggestion) {
    if (!window.confirm('제안 글 전체를 새 버전으로 받을까요? 지난 버전은 그대로 남아요')) return;
    void decide.run(
      `accept:${s.id}`,
      () => api<Item>('POST', `/api/room-suggestions/${s.id}/accept`, { version: s.version }),
      { done: '제안을 새 버전으로 받음', reload },
    );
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

  if (editing && latest && it.kind === 'post')
    return (
      <div className="edit-screen">
        <header className="edit-top">
          <button
            type="button"
            className="ghost"
            onClick={() => {
              save.clear();
              setEditing(false);
            }}
          >
            ← 편집 닫기
          </button>
          <b>{it.title}</b>
          <small>
            {ITEM_KIND_LABELS[it.kind]} · v{latest.n}에서 고치는 중
          </small>
        </header>
        <div className="edit-main">
          <CollabEditor
            itemId={itemId}
            latest={{ n: latest.n, body: latest.body ?? '' }}
            readOnly={!writable}
            who={who}
            busy={save.busy !== null}
            problem={save.problem}
            onSave={write}
            suggestions={it.suggestions}
            onCloseSuggestion={closeSuggestion}
            onClose={() => {
              save.clear();
              setEditing(false);
            }}
          />
          <EditSide
            room={room}
            item={it}
            comments={mine}
            canComment={canComment && !room.archived}
            mayResolve={mayResolve}
            live={live}
            reload={reloadBoard}
          />
        </div>
      </div>
    );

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
        {it.kind === 'post' && !editing && (
          <button type="button" className="ghost" onClick={() => setEditing(true)}>
            {writable ? '편집기 열기' : '쓰는 중 보기'}
          </button>
        )}
        {writable && it.kind === 'card' && !editing && (
          <button type="button" className="ghost" onClick={() => setEditing(true)}>
            새 버전 찍기
          </button>
        )}
        {writable &&
          it.kind !== 'post' &&
          it.kind !== 'penpot' &&
          it.kind !== 'card' &&
          it.kind !== 'link' && (
            <FilePick
              kind={room.kind}
              label="새 버전 올리기"
              busy={save.busy !== null}
              onPick={upload}
            />
          )}
      </header>
      {editing && latest && it.kind === 'card' && (
        <CardMaker
          roomId={room.id}
          itemId={itemId}
          start={{ templateId: latest.templateId ?? '', cards: latest.cardSlots?.cards ?? [] }}
          images={images}
          onDone={() => {
            setEditing(false);
            setPicked(null);
            void reload();
          }}
          onClose={() => setEditing(false)}
        />
      )}
      {!editing && save.problem && <p className="error">{save.problem}</p>}
      {decide.problem && <p className="error">{decide.problem}</p>}
      {!editing && it.suggestions.length > 0 && (
        <div className="stack">
          <p className="note">
            AI 제안 {it.suggestions.length}개: 같이 쓰기에서 문단마다 받거나 버려요. 원래 글이
            그대로면 모두 받기로 새 버전이 돼요
          </p>
          {writable &&
            it.suggestions.map((s) => (
              <div key={s.id} className="row">
                <small>
                  {[`v${s.baseN}에서`, s.note, when(s.createdAt)].filter(Boolean).join(' · ')}
                </small>
                <button
                  type="button"
                  className="small"
                  disabled={decide.busy !== null || s.baseN !== latest?.n}
                  title={
                    s.baseN !== latest?.n ? '새 버전이 생겨 편집기에서 골라 받아요' : undefined
                  }
                  onClick={() => acceptSuggestion(s)}
                >
                  모두 받기
                </button>
              </div>
            ))}
        </div>
      )}
      <div className="row">
        {it.versions.map((v) => (
          <button
            key={v.id}
            type="button"
            className="chip"
            aria-pressed={v.id === shown?.id}
            title={[BY_LABELS[v.byKind], v.note, reviewLabel(v.review), when(v.createdAt)]
              .filter(Boolean)
              .join(' · ')}
            onClick={() => setPicked(v.id)}
          >
            v{v.n}
          </button>
        ))}
        {it.versions.length > 1 && (
          <select
            className="input small"
            aria-label="비교할 버전"
            value={base?.id ?? ''}
            onChange={(e) => setAgainst(e.target.value || null)}
          >
            <option value="">비교 안 함</option>
            {it.versions
              .filter((v) => v.id !== shown?.id)
              .map((v) => (
                <option key={v.id} value={v.id}>
                  v{v.n}과 비교
                </option>
              ))}
          </select>
        )}
      </div>
      {shown && base && (
        <VersionCompare
          older={base.n < shown.n ? base : shown}
          newer={base.n < shown.n ? shown : base}
          title={it.title}
        />
      )}
      {shown && !base && (
        <>
          <small className="note">
            v{shown.n} · {BY_LABELS[shown.byKind]}
            {shown.engine ? ` (${engineLabel(shown.engine)})` : ''} · {when(shown.createdAt)}
            {shown.note ? ` · ${shown.note}` : ''}
            {reviewLabel(shown.review) ? ` · ${reviewLabel(shown.review)}` : ''}
          </small>
          {shown.review?.state === 'done' && shown.review.summary && (
            <p className="note">검토 요약: {shown.review.summary}</p>
          )}
          <VersionChecks checks={shown.checks} />
          <VersionPane
            key={shown.id}
            roomId={room.id}
            version={shown}
            title={it.title}
            comments={mine.filter((c) => c.itemVersionId === shown.id)}
            canComment={canComment && !room.archived}
            mayResolve={mayResolve}
            reload={reloadBoard}
          />
        </>
      )}
    </article>
  );
}
