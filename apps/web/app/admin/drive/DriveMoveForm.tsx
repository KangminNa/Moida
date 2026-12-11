'use client';

import { type FormEvent, useState } from 'react';

/** 옮길 곳 하나: 폴더 id (null = 맨 위)와 맨 위부터의 경로 이름 */
export type DrivePlace = { id: string | null; label: string };

// 옮기기: 갈 폴더를 고른다. 고를 수 있는 곳(자기 · 자기 아래 빼고)은 패널이 정해 준다. 깊이 · 이름은 서버가 막는다
export function DriveMoveForm({
  places,
  current,
  busy,
  problem,
  onSubmit,
  onClose,
}: {
  places: readonly DrivePlace[];
  current: string | null;
  busy: boolean;
  problem: string | null;
  onSubmit: (placeId: string | null) => Promise<boolean>;
  onClose: () => void;
}) {
  const [place, setPlace] = useState(current ?? '');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (await onSubmit(place === '' ? null : place)) onClose();
  }

  return (
    <form className="drive-inline" onSubmit={submit}>
      <select
        className="input"
        aria-label="옮길 폴더"
        value={place}
        onChange={(e) => setPlace(e.target.value)}
      >
        {places.map((p) => (
          <option key={p.id ?? ''} value={p.id ?? ''}>
            {p.label}
          </option>
        ))}
      </select>
      <button type="submit" className="cta small" disabled={busy || place === (current ?? '')}>
        옮기기
      </button>
      <button type="button" className="ghost small" onClick={onClose}>
        닫기
      </button>
      {problem && <p className="error">{problem}</p>}
    </form>
  );
}
