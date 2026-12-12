'use client';

import { type FormEvent, useState } from 'react';
import { Icon } from '../../_ui/Icon';

// 찾기 결과 화면의 검색창: 고쳐서 Enter면 새 찾기. 지우기 단추는 글만 비운다
export function FindForm({
  initialQ,
  busy,
  onSubmit,
}: {
  initialQ: string;
  busy: boolean;
  onSubmit: (q: string) => void;
}) {
  const [q, setQ] = useState(initialQ);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (q.trim()) onSubmit(q.trim());
  }

  return (
    <form className="find-bar" onSubmit={submit}>
      <Icon name="search" />
      <input
        aria-label="찾을 말"
        value={q}
        maxLength={200}
        placeholder="찾을 말"
        onChange={(e) => setQ(e.target.value)}
        disabled={busy}
      />
      {q && (
        <button type="button" className="find-clear" aria-label="지우기" onClick={() => setQ('')}>
          <Icon name="x" />
        </button>
      )}
    </form>
  );
}
