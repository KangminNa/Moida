'use client';

import { useState } from 'react';

/** 메모 길이 (서버 RoomRequest.NOTE_MAX) */
const NOTE_MAX = 1000;

/** 관리자가 요청 하나를 정한다 (W3b): 메모(회원에게도 보인다) · 승인 · 반려. 보내기는 패널이 한다 */
export function RequestDecideForm({
  busy,
  onDecide,
}: {
  busy: boolean;
  onDecide: (approve: boolean, note: string) => void;
}) {
  const [note, setNote] = useState('');
  return (
    <div className="row">
      <input
        className="input grow"
        value={note}
        maxLength={NOTE_MAX}
        placeholder="메모 (회원에게도 보여요)"
        aria-label="메모"
        onChange={(e) => setNote(e.target.value)}
      />
      <button
        type="button"
        className="cta small"
        disabled={busy}
        onClick={() => onDecide(true, note.trim())}
      >
        승인
      </button>
      <button
        type="button"
        className="ghost"
        disabled={busy}
        onClick={() => onDecide(false, note.trim())}
      >
        반려
      </button>
    </div>
  );
}
