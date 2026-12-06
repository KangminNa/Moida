'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api, uploadFile } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { BoardActions } from './BoardActions';
import { BoardSide } from './BoardSide';
import { BoardStage } from './BoardStage';
import { fileProblem, pastedName, takesFileVersion } from './board-drop';
import { CardMaker, cardImages } from './CardMaker';
import { DropAsk } from './DropAsk';
import { ItemDetail } from './ItemDetail';
import { type LinkDraft, LinkForm } from './LinkForm';
import { useBoard } from './live';
import { PenpotImport } from './PenpotImport';
import { type PostDraft, PostForm } from './PostForm';
import type { Comment, Item, Room } from './types';
import './work.css';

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

// 작업의 결과물 (docs/작업장.md 12.5, F안 보드): 결과물마다 프레임 한 장과 옆 칸(고른 결과물의 버전 · 댓글, 없으면 작업 전체의 댓글).
// 더하기는 새 글(블로그) · 파일 올리기 · 카드뉴스(W4b) · Penpot, 끌어 놓기 · 붙여넣기도 된다 (프레임 위면 새 버전을 묻는다).
// 결과물을 열면(?item=) 그 결과물 하나. 관리자 콘솔과 회원 화면이 함께 쓴다 (길이 같다: api/rooms/:id/…)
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
  const [adding, setAdding] = useState<'post' | 'card' | 'penpot' | 'link' | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [ask, setAsk] = useState<{ file: File; target: Item } | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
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
      setAdding(null);
      router.push(hrefOf(reply.data.id));
    }
    return !!reply?.ok;
  }

  /** 코드 작업의 링크 (C): PR · 미리 보기 · 브랜치 */
  async function link(draft: LinkDraft): Promise<boolean> {
    const requestId = crypto.randomUUID();
    const reply = await save.run(
      'link',
      () =>
        api<Item>('POST', `/api/rooms/${room.id}/links`, {
          requestId,
          title: draft.title,
          kind: draft.kind,
          url: draft.url,
          state: draft.state,
        }),
      { done: '링크 올림', reload: board.reload },
    );
    if (reply?.ok) {
      setAdding(null);
      router.push(hrefOf(reply.data.id));
    }
    return !!reply?.ok;
  }

  /** 파일 하나 올리기: itemId가 있으면 그 결과물의 새 버전 */
  async function upload(file: File, target: Item | null) {
    const q = new URLSearchParams({ name: file.name, ...(target ? { itemId: target.id } : {}) });
    const reply = await save.run(
      target ? `upload-${target.id}` : 'upload',
      () => uploadFile<Item>(`/api/rooms/${room.id}/files?${q}`, file, 'application/octet-stream'),
      { done: target ? `${target.title} 새 버전` : '파일 올림', reload: board.reload },
    );
    if (reply?.ok) setSelected(reply.data.id);
  }

  /** 놓은 · 붙여 넣은 파일: 하나를 파일 결과물 위에 놓았으면 묻고, 아니면 새 결과물로 차례로 */
  async function received(files: File[], target: Item | null) {
    const named = files.map(pastedName);
    const bad = named.map((f) => fileProblem(f, room.kind)).find(Boolean) ?? null;
    setRefused(bad);
    const fine = named.filter((f) => !fileProblem(f, room.kind));
    const [one] = fine;
    if (fine.length === 1 && one && target && takesFileVersion(target)) {
      setAsk({ file: one, target });
      return;
    }
    for (const file of fine) await upload(file, null);
  }

  if (!b)
    return board.error ? (
      <p className="error">{board.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );

  if (itemId)
    return (
      <div className="room-board">
        <div className="row">
          <Link className="ghost" href={hrefOf(null)}>
            보드로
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
      </div>
    );

  const picked = b.items.find((it) => it.id === selected) ?? null;
  return (
    <div className="room-board">
      {writable && adding === null && (
        <BoardActions
          room={room}
          busy={save.busy !== null}
          onWrite={() => setAdding('post')}
          onUpload={(file) => void upload(file, null)}
          onCard={() => setAdding('card')}
          onPenpot={() => setAdding('penpot')}
          onLink={() => setAdding('link')}
        />
      )}
      {writable && adding === 'penpot' && room.kind === 'design' && (
        <PenpotImport
          roomId={room.id}
          onDone={(item) => {
            setAdding(null);
            void board.reload();
            router.push(hrefOf(item.id));
          }}
        />
      )}
      {writable && adding === 'card' && (
        <CardMaker
          roomId={room.id}
          itemId={null}
          start={{ templateId: '', cards: [] }}
          images={cardImages(b.items)}
          onDone={(item) => {
            setAdding(null);
            void board.reload();
            router.push(hrefOf(item.id));
          }}
          onClose={() => setAdding(null)}
        />
      )}
      {adding === 'post' && (
        <PostForm
          start={{ title: '', body: '' }}
          withNote={false}
          busy={save.busy !== null}
          problem={save.problem}
          onSubmit={post}
          onClose={() => {
            save.clear();
            setAdding(null);
          }}
        />
      )}
      {adding === 'link' && room.kind === 'code' && (
        <LinkForm
          busy={save.busy !== null}
          problem={save.problem}
          onSubmit={link}
          onClose={() => {
            save.clear();
            setAdding(null);
          }}
        />
      )}
      {adding !== 'post' && adding !== 'link' && save.problem && (
        <p className="error">{save.problem}</p>
      )}
      {refused && <p className="error">{refused}</p>}
      <div className="board">
        <BoardStage
          items={b.items}
          comments={b.comments}
          selected={selected}
          hint={
            writable
              ? `결과물 ${b.items.length}개 · 끌어 놓기 · 붙여넣기로 올려요`
              : `결과물 ${b.items.length}개`
          }
          canDrop={writable && adding === null}
          onSelect={setSelected}
          onOpen={(id) => router.push(hrefOf(id))}
          onFiles={(files, target) => void received(files, target)}
        />
        <BoardSide
          room={room}
          item={picked}
          comments={b.comments}
          href={picked ? hrefOf(picked.id) : null}
          canComment={may.comment && !room.archived}
          canUpload={writable}
          mayResolve={may.resolve}
          reload={board.reload}
        />
        {ask && (
          <DropAsk
            file={ask.file}
            targetTitle={ask.target.title}
            busy={save.busy !== null}
            onVersion={() => {
              const { file, target } = ask;
              setAsk(null);
              void upload(file, target);
            }}
            onNew={() => {
              const { file } = ask;
              setAsk(null);
              void upload(file, null);
            }}
            onCancel={() => setAsk(null)}
          />
        )}
      </div>
    </div>
  );
}
