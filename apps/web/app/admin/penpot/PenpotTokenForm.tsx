'use client';

import { useState } from 'react';
import { SaveButton } from '../../_ui/SaveButton';

// Penpot 접근 토큰 (관리자 계정의 Penpot › 설정 › 접근 토큰). 서버가 잠가 두고 다시 보이지 않는다
export function PenpotTokenForm({
  tokenSet,
  busy,
  saved,
  problem,
  onSubmit,
}: {
  tokenSet: boolean;
  busy: boolean;
  saved: boolean;
  problem: string | null;
  /** null이면 토큰을 뺀다 */
  onSubmit: (token: string | null) => void;
}) {
  const [token, setToken] = useState('');

  function submit(event: React.FormEvent) {
    event.preventDefault();
    onSubmit(token.trim());
  }

  function remove() {
    if (!window.confirm('토큰을 뺄까요? 디자인 작업을 Penpot로 열 수 없게 돼요')) return;
    onSubmit(null);
  }

  return (
    <form className="stack" onSubmit={submit}>
      {problem && <p className="error">{problem}</p>}
      <label className="field">
        <span>{tokenSet ? '접근 토큰 바꾸기' : '접근 토큰'}</span>
        <input
          className="input"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={token}
          minLength={10}
          maxLength={2000}
          onChange={(e) => setToken(e.target.value)}
          required
        />
        <small>
          Penpot 관리자 계정의 설정 › 접근 토큰에서 만든 값. 저장하면 다시 보이지 않아요
        </small>
      </label>
      <div className="row">
        <SaveButton busy={busy} saved={saved} disabled={!token.trim()} />
        {tokenSet && (
          <button type="button" className="ghost" disabled={busy} onClick={remove}>
            토큰 빼기
          </button>
        )}
      </div>
    </form>
  );
}
