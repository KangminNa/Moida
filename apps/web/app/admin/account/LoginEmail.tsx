'use client';

import { useState } from 'react';
import type { Owner } from '../../_account/types';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';

// 로그인 메일 (2026-11-26): 로그인에 쓰는 메일. 아이디로 만든 계정을 메일로 옮기는 길이기도 하다.
// 지금 비밀번호를 넣어야 바뀐다 (메일 코드는 2026-12-16에 메일 플러그인과 함께 지웠다)
export function LoginEmail({
  owner,
  onChanged,
}: {
  owner: Owner;
  onChanged: (owner: Owner) => void;
}) {
  const usesEmail = owner.login.includes('@');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const action = useAction();
  const busy = action.busy !== null;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const reply = await action.run(
      'email',
      () => api<Owner>('PUT', '/api/auth/email', { email, password }),
      { done: '로그인 메일을 바꿨어요' },
    );
    if (!reply?.ok) return;
    setEmail('');
    setPassword('');
    onChanged(reply.data);
  }

  return (
    <form className="panel" onSubmit={save} aria-label="로그인 메일">
      <h2>로그인 메일</h2>
      <p className="note">
        {usesEmail ? `지금은 ${owner.login}` : `지금은 아이디(${owner.login})로 로그인해요`}
      </p>
      <label className="field">
        <span>새 메일</span>
        <input
          className="input"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          required
        />
      </label>
      <label className="field">
        <span>지금 비밀번호</span>
        <input
          className="input"
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          required
        />
      </label>
      {action.problem && <p className="error">{action.problem}</p>}
      <button className="cta" type="submit" disabled={busy || !email.includes('@') || !password}>
        <span>{busy ? '바꾸는 중' : '로그인 메일 바꾸기'}</span>
        <span className="arr">→</span>
      </button>
    </form>
  );
}
