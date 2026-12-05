'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, uploadFile } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { when } from '../_task/labels';
import { CardMaker, cardImages } from './CardMaker';
import { CommentsBox } from './CommentsBox';
import { FilePick } from './FilePick';
import { ItemDetail } from './ItemDetail';
import { BY_LABELS, ITEM_KIND_LABELS } from './labels';
import { useBoard } from './live';
import { PenpotImport } from './PenpotImport';
import { type PostDraft, PostForm } from './PostForm';
import type { Comment, Item, Room } from './types';

/** 이 화면에서 할 수 있는 것 (관리자는 모두, 회원은 참여 권한만큼. 서버가 다시 본다) */
export type BoardMay = {
  /** 글 쓰기 · 파일 올리기 · 새 버전 (edit 이상) */
  write: boolean;
  /** 댓글 (comment 이상) */
  comment: boolean;
  /** 댓글 끝내기 */
  resolve: (comment: Comment) => boolean;
  /** 변경 신호를 받는가 (관리자만, 회원 화면은 false) */
  live: boolean;
  /** 같이 쓰기의 커서에 보일 이름 */
  who: string;
};

// 작업의 결과물 (docs/작업장.md 12.5): 새 글(블로그) · 파일 올리기 · 카드뉴스 만들기(W4b), 결과물 목록(새것부터), 연 결과물(?item=)의 버전 · 댓글,
// 아무것도 열지 않았으면 작업 전체의 댓글. 관리자 콘솔과 회원 화면이 함께 쓴다 (길이 같다: api/rooms/:id/…)
export function RoomBoard({
  room,
  itemId,
  hrefOf,
  may,
}: {
  room: Room;
  /** 연 결과물 (주소의 ?item=). 없으면 null */
  itemId: string | null;
  /** 결과물을 여는 주소 (null이면 닫기) */
  hrefOf: (itemId: string | null) => string;
  may: BoardMay;
}) {
  const router = useRouter();
  const board = useBoard(room.id, may.live);
  const save = useAction();
  const [writing, setWriting] = useState(false);
  const [penpot, setPenpot] = useState(false);
  const [carding, setCarding] = useState(false);
  const b = board.data;
  const writable = may.write && !room.archived;

  async function post(draft: PostDraft): Promise<boolean> {
    const requestId = crypto.randomUUID();
    const reply = await save.run(
      'post',
      () =>
        api<Item>('POST', `/api/rooms/${room.id}/posts`, {
          requestId,
          title: draft.title,
          body: draft.body,
        }),
      { done: '글 저장', reload: board.reload },
    );
    if (reply?.ok) {
      setWriting(false);
      router.push(hrefOf(reply.data.id));
    }
    return !!reply?.ok;
  }

  function upload(file: File) {
    void save.run(
      'upload',
      () =>
        uploadFile<Item>(
          `/api/rooms/${room.id}/files?${new URLSearchParams({ name: file.name })}`,
          file,
          'application/octet-stream',
        ),
      { done: '파일 올림', reload: board.reload },
    );
  }

  if (!b)
    return board.error ? (
      <p className="error">{board.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );

  return (
    <div className="room-board">
      {writable && !writing && (
        <div className="row">
          {room.kind === 'blog' && (
            <button type="button" className="cta small" onClick={() => setWriting(true)}>
              새 글
            </button>
          )}
          <FilePick
            kind={room.kind}
            label="파일 올리기"
            busy={save.busy !== null}
            onPick={upload}
          />
          <button
            type="button"
            className="ghost"
            aria-expanded={carding}
            onClick={() => setCarding((open) => !open)}
          >
            카드뉴스 만들기
          </button>
          {room.kind === 'design' && (
            <button
              type="button"
              className="ghost"
              aria-expanded={penpot}
              onClick={() => setPenpot((open) => !open)}
            >
              Penpot에서 가져오기
            </button>
          )}
        </div>
      )}
      {writable && penpot && room.kind === 'design' && (
        <PenpotImport
          roomId={room.id}
          onDone={(item) => {
            void board.reload();
            router.push(hrefOf(item.id));
          }}
        />
      )}
      {writable && carding && (
        <CardMaker
          roomId={room.id}
          itemId={null}
          start={{ templateId: '', cards: [] }}
          images={cardImages(b.items)}
          onDone={(item) => {
            setCarding(false);
            void board.reload();
            router.push(hrefOf(item.id));
          }}
          onClose={() => setCarding(false)}
        />
      )}
      {writing && (
        <PostForm
          start={{ title: '', body: '' }}
          withNote={false}
          busy={save.busy !== null}
          problem={save.problem}
          onSubmit={post}
          onClose={() => {
            save.clear();
            setWriting(false);
          }}
        />
      )}
      {!writing && save.problem && <p className="error">{save.problem}</p>}
      {itemId && (
        <>
          <div className="row">
            <Link className="ghost" href={hrefOf(null)}>
              목록으로
            </Link>
          </div>
          <ItemDetail
            key={itemId}
            room={room}
            itemId={itemId}
            comments={b.comments}
            canWrite={may.write}
            canComment={may.comment}
            mayResolve={may.resolve}
            live={may.live}
            who={may.who}
            images={cardImages(b.items)}
            reloadBoard={board.reload}
          />
        </>
      )}
      {b.items.length === 0 ? (
        <p className="rows-empty">결과물 없음</p>
      ) : (
        <ul className="list" aria-label="결과물">
          {b.items.map((it) => {
            const v = it.versions[0];
            return (
              <li
                key={it.id}
                className="list-cell app-row"
                aria-current={it.id === itemId ? 'true' : undefined}
              >
                <div className="item-main">
                  <b>
                    {it.title} <span className="pill">{ITEM_KIND_LABELS[it.kind]}</span>
                  </b>
                  <small>
                    {v ? `v${v.n} · ${BY_LABELS[v.byKind]} · ${when(v.createdAt)}` : '버전 없음'}
                  </small>
                </div>
                <Link className="ghost" href={hrefOf(it.id)}>
                  열기
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {!itemId && (
        <CommentsBox
          roomId={room.id}
          comments={b.comments.filter((c) => c.itemVersionId === null)}
          itemVersionId={null}
          canComment={may.comment && !room.archived}
          mayResolve={may.resolve}
          reload={board.reload}
        />
      )}
    </div>
  );
}
