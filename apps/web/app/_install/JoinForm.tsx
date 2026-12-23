'use client';

import { useState } from 'react';
import type { Join } from '../_account/types';
import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { MoidaMark } from '../_ui/MoidaMark';

/** 비밀번호의 가장 짧은 길이 (서버와 같다) */
const PASSWORD_MIN = 10;

// 초대받은 사람의 가입 카드 (O5a). 들어오면 바로 로그인한 채 작업 화면으로
export function JoinForm({
  token,
  join,
  stop,
  loggedIn,
}: {
  token: string;
  join: Join | null;
  /** 가입할 수 없는 까닭 */
  stop: string | null;
  loggedIn: boolean;
}) {
  const [displayName, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const action = useAction();
  const busy = action.busy !== null;
  const ready = displayName.trim() && email.includes('@') && password.length >= PASSWORD_MIN;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const reply = await action.run('join', () =>
      api('POST', `/api/join/${encodeURIComponent(token)}`, {
        displayName: displayName.trim(),
        email: email.trim(),
        password,
      }),
    );
    if (reply?.ok) window.location.replace('/admin');
  }

  return (
    <>
      <header className="top">
        <a className="brand" href="/" aria-label="홈">
          <MoidaMark />
          Moida
        </a>
      </header>
      <main className="center">
        {join ? (
          <form className="panel-card" onSubmit={submit} aria-label="초대 받기">
            <MoidaMark size={56} gather />
            <h1>{join.team}에 들어가기</h1>
            <p>
              {join.inviter}님이 초대했어요. 팀의 세션을 함께 보고, 내 세션도 팀에게 보여요. 일은 내
              컴퓨터에서 해요
            </p>
            <label className="field">
              <span>이름</span>
              <input
                className="input"
                value={displayName}
                onChange={(e) => setName(e.target.value)}
                autoComplete="name"
                maxLength={50}
                required
              />
            </label>
            <label className="field">
              <span>메일</span>
              <input
                className="input"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                autoComplete="username"
                required
              />
            </label>
            <label className="field">
              <span>비밀번호 ({PASSWORD_MIN}자 이상)</span>
              <input
                className="input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                minLength={PASSWORD_MIN}
                required
              />
            </label>
            {action.problem && <p className="error">{action.problem}</p>}
            <button className="cta" type="submit" disabled={busy || !ready}>
              <span>{busy ? '들어가는 중' : '들어가기'}</span>
              <span className="arr">→</span>
            </button>
          </form>
        ) : (
          <section className="panel-card" aria-label="초대">
            <MoidaMark size={56} gather />
            <h1>{loggedIn ? '로그인한 상태예요' : '쓸 수 없는 초대예요'}</h1>
            <p>{stop}</p>
            <a className="ghost wide" href={loggedIn ? '/admin' : '/login'}>
              {loggedIn ? '작업 화면으로' : '로그인으로'}
            </a>
          </section>
        )}
      </main>
    </>
  );
}
