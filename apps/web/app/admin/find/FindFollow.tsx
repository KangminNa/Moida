'use client';

import { type FormEvent, useState } from 'react';
import { Icon } from '../../_ui/Icon';

// 이어 묻기 칸 (2026-12-12): 결과 아래에 둔다. 앞에서 찾은 것으로 먼저 거르고, 모자랄 때만 더 읽는다
export function FindFollow({ busy, onSubmit }: { busy: boolean; onSubmit: (q: string) => void }) {
  const [q, setQ] = useState('');

  function submit(e: FormEvent) {
    e.preventDefault();
    if (q.trim()) onSubmit(q.trim());
  }

  return (
    <form className="find-follow" onSubmit={submit}>
      <input
        aria-label="이어 묻기"
        value={q}
        maxLength={200}
        placeholder="이어 묻기 (예: 그중 주차되는 곳)"
        onChange={(e) => setQ(e.target.value)}
        disabled={busy}
      />
      <button type="submit" className="cta" disabled={busy || !q.trim()} aria-label="이어 묻기">
        <Icon name="up" />
      </button>
    </form>
  );
}
