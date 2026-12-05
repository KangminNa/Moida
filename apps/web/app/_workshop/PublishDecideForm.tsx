'use client';

import { useState } from 'react';
import { usePublishPlaces } from './live';

/** 메모 길이 (서버 Publish.NOTE_MAX) */
const NOTE_MAX = 1000;

/** 관리자가 발행 계획 하나를 정한다 (W4c): 보낼 구독 흐름 · 메모 · 승인 · 버리기. 보내기는 부르는 쪽이 한다.
 *  흐름의 이름은 구독한 사람의 검색어라 관리자 화면에만 있다 */
export function PublishDecideForm({
  busy,
  aimed,
  onDecide,
}: {
  busy: boolean;
  /** 계획에 미리 고른 흐름 (관리자가 올린 것) */
  aimed: string | null;
  onDecide: (approve: boolean, place: string | null, note: string) => void;
}) {
  const places = usePublishPlaces();
  const [place, setPlace] = useState(aimed ?? '');
  const [note, setNote] = useState('');
  const list = places.data?.places ?? [];
  const closed = places.data !== null && !places.data.mailReady;
  return (
    <div className="stack">
      <div className="row">
        <select
          className="input grow"
          value={place}
          aria-label="보낼 구독 흐름"
          onChange={(e) => setPlace(e.target.value)}
        >
          <option value="">보낼 흐름 고르기</option>
          {list.map((p) => (
            <option key={p.ref} value={p.ref}>
              {p.label} · {p.readers}명
            </option>
          ))}
        </select>
      </div>
      {places.data !== null && list.length === 0 && (
        <small>매일 · 매주 구독이 있어야 보낼 수 있어요</small>
      )}
      {closed && (
        <small className="error">메일을 보낼 수 없어요 (웹 주소 · 메일 플러그인 확인)</small>
      )}
      <div className="row">
        <input
          className="input grow"
          value={note}
          maxLength={NOTE_MAX}
          placeholder="메모 (작업의 참여자에게도 보여요)"
          aria-label="메모"
          onChange={(e) => setNote(e.target.value)}
        />
        <button
          type="button"
          className="cta small"
          disabled={busy || place === '' || closed}
          onClick={() => onDecide(true, place, note.trim())}
        >
          승인하고 보내기
        </button>
        <button
          type="button"
          className="ghost"
          disabled={busy}
          onClick={() => onDecide(false, null, note.trim())}
        >
          버리기
        </button>
      </div>
    </div>
  );
}
