'use client';

import { useState } from 'react';
import { FilePick } from './FilePick';
import type { Room } from './types';

// 보드의 더하기 단추들 (F안): 새 글 · 카드뉴스 · Penpot(디자인 작업) · 링크(코드 작업, C) · 파일 올리기.
// 폰 폭에서는 "＋ 올리기" 하나로 접고 누르면 아래에서 올라오는 시트로 연다
export function BoardActions({
  room,
  busy,
  onWrite,
  onUpload,
  onCard,
  onPenpot,
  onLink,
}: {
  room: Room;
  busy: boolean;
  onWrite: () => void;
  onUpload: (file: File) => void;
  onCard: () => void;
  onPenpot: () => void;
  onLink: () => void;
}) {
  const [sheet, setSheet] = useState(false);
  const pick = (run: () => void) => () => {
    setSheet(false);
    run();
  };
  return (
    <>
      <button
        type="button"
        className="cta small board-add"
        aria-expanded={sheet}
        onClick={() => setSheet((on) => !on)}
      >
        ＋ 올리기
      </button>
      <div className={sheet ? 'board-actions is-open' : 'board-actions'}>
        {(room.kind === 'blog' || room.kind === 'design') && (
          <button type="button" className="cta small" onClick={pick(onWrite)}>
            새 글
          </button>
        )}
        {room.kind === 'code' && (
          <button type="button" className="cta small" onClick={pick(onLink)}>
            링크 올리기
          </button>
        )}
        <FilePick
          kind={room.kind}
          label="파일 올리기"
          busy={busy}
          onPick={(file) => {
            setSheet(false);
            onUpload(file);
          }}
        />
        {(room.kind === 'blog' || room.kind === 'design') && (
          <button type="button" className="ghost" onClick={pick(onCard)}>
            카드뉴스 만들기
          </button>
        )}
        {room.kind === 'design' && (
          <button type="button" className="ghost" onClick={pick(onPenpot)}>
            Penpot에서 가져오기
          </button>
        )}
        <button type="button" className="ghost board-sheet-close" onClick={() => setSheet(false)}>
          닫기
        </button>
      </div>
    </>
  );
}
