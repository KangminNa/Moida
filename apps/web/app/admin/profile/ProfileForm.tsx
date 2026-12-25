'use client';

import { useState } from 'react';

/** 블록 → 화면 이름 (서버 ProfileNote.BLOCK_NAMES와 같다) */
export const PROFILE_BLOCKS = [
  { key: 'me', name: '나' },
  { key: 'company', name: '회사' },
  { key: 'work', name: '일하는 방식' },
] as const;

// 기록 한 줄 쓰기: 블록과 한 줄(300자). 보낼 본문만 만들고 저장은 패널이 한다
export function ProfileForm({
  busy,
  onSubmit,
}: {
  busy: boolean;
  onSubmit: (body: { block: string; body: string }) => void;
}) {
  const [block, setBlock] = useState<string>('me');
  const [body, setBody] = useState('');
  return (
    <form
      className="row-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (body.trim()) onSubmit({ block, body: body.trim() });
      }}
    >
      <select
        className="input"
        aria-label="블록"
        value={block}
        onChange={(e) => setBlock(e.target.value)}
      >
        {PROFILE_BLOCKS.map((b) => (
          <option key={b.key} value={b.key}>
            {b.name}
          </option>
        ))}
      </select>
      <input
        className="input"
        aria-label="기록 한 줄"
        maxLength={300}
        placeholder="예: 결론부터 짧게 듣고 싶다"
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <button type="submit" disabled={busy || !body.trim()}>
        더하기
      </button>
    </form>
  );
}
