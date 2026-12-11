'use client';

import { type FormEvent, useState } from 'react';

// 이름 하나 (새 폴더 · 이름 바꾸기). 저장하면 닫힌다. 같은 이름 · 쓸 수 없는 글자는 서버가 막고 그 까닭을 보인다
export function DriveNameForm({
  initial,
  label,
  busy,
  problem,
  onSubmit,
  onClose,
}: {
  initial: string;
  /** 버튼 이름 (추가 · 저장) */
  label: string;
  busy: boolean;
  problem: string | null;
  onSubmit: (name: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const [name, setName] = useState(initial);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (await onSubmit(name.trim())) onClose();
  }

  return (
    <form className="drive-inline" onSubmit={submit}>
      <input
        className="input"
        aria-label="이름"
        value={name}
        maxLength={120}
        required
        // biome-ignore lint/a11y/noAutofocus: 누르자마자 이름을 쓰는 칸
        autoFocus
        onChange={(e) => setName(e.target.value)}
      />
      <button type="submit" className="cta small" disabled={busy || name.trim() === ''}>
        {label}
      </button>
      <button type="button" className="ghost small" onClick={onClose}>
        닫기
      </button>
      {problem && <p className="error">{problem}</p>}
    </form>
  );
}
