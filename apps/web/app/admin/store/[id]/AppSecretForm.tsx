'use client';

import { type FormEvent, useState } from 'react';

// 앱 함수의 비밀값 하나 넣기 (docs/앱함수.md 4장, 원칙 8: 사람이 직접 넣고 AI를 거치지 않는다).
// 값은 화면에 다시 보이지 않는다: 넣은 뒤에는 "넣음"만 보이고, 바꾸려면 새 값을 넣는다
export function AppSecretForm({
  name,
  busy,
  onSubmit,
}: {
  name: string;
  busy: boolean;
  onSubmit: (value: string) => void;
}) {
  const [value, setValue] = useState('');

  function submit(event: FormEvent) {
    event.preventDefault();
    if (value.length === 0) return;
    onSubmit(value);
    setValue('');
  }

  return (
    <form className="row" onSubmit={submit}>
      <input
        className="input"
        type="password"
        autoComplete="off"
        aria-label={`${name}의 값`}
        placeholder="새 값"
        maxLength={8192}
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      <button type="submit" className="ghost small" disabled={busy || value.length === 0}>
        저장
      </button>
    </form>
  );
}
