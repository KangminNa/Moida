'use client';

import { useState } from 'react';
import type { Member, TermsNow } from '../_account/types';
import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';

type Term = NonNullable<TermsNow['terms']>;
type Agree = { terms: number; privacy: number };

// 회원 가입 · 로그인 한 화면 (docs/작업장.md 12.1, 2026-12-06 전에는 검색의 /search/join): 메일 → 6자리 코드(10분, 5번) → 확인. 비밀번호는 없다.
// 처음 주소면 서버가 422 consent_required로 답하고, 그때 약관 둘을 펼쳐 동의를 받아 다시 확인한다 (코드는 그대로 살아 있다).
// 끝나면 돌아갈 곳으로 바꿔치기 (뒤로 가기가 이 화면으로 오지 않게)
export function JoinPanel({ terms, back }: { terms: TermsNow; back: string }) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const action = useAction();
  const sending = useAction();
  const shown: (readonly [string, Term])[] = [];
  if (terms.terms) shown.push(['이용약관', terms.terms]);
  if (terms.privacy) shown.push(['개인정보처리방침', terms.privacy]);

  async function sendCode() {
    const reply = await sending.run('code', () =>
      api<null>('POST', '/api/members/code', { email }),
    );
    if (reply?.ok) setSentTo(email.trim());
  }

  async function verify(event: React.FormEvent) {
    event.preventDefault();
    const agree: Agree | null =
      asking && agreed && terms.terms && terms.privacy
        ? { terms: terms.terms.version, privacy: terms.privacy.version }
        : null;
    const reply = await action.run('verify', () =>
      api<Member>('POST', '/api/members/verify', {
        email,
        code,
        ...(agree ? { agree } : {}),
      }),
    );
    if (reply?.ok) location.replace(back);
    else if (reply && !reply.ok && reply.error.reason === 'consent_required') setAsking(true);
  }

  return (
    <form className="member-form" onSubmit={verify}>
      <label className="field">
        <span>메일</span>
        <span className="member-inline">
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
          <button
            className="ghost"
            type="button"
            disabled={sending.busy !== null || !email}
            onClick={sendCode}
          >
            {sentTo ? '다시 받기' : '코드 받기'}
          </button>
        </span>
        <small>
          {sentTo
            ? `${sentTo}로 6자리 코드를 보냈어요 (10분). 없으면 스팸함을 봐 주세요`
            : '처음이면 가입, 가입한 메일이면 로그인이에요. 비밀번호는 없어요'}
        </small>
      </label>
      {sending.problem && <p className="error">{sending.problem}</p>}
      <label className="field">
        <span>코드</span>
        <input
          className="input"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          required
        />
      </label>
      {asking && (
        <>
          {shown.map(([label, term]) => (
            <details className="member-terms" key={label}>
              <summary>{label} 보기</summary>
              <div className="member-term">{term.body}</div>
            </details>
          ))}
          <label className="member-check">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span>위 약관에 동의하고 가입해요</span>
          </label>
        </>
      )}
      {action.problem && !(asking && !agreed) && <p className="error">{action.problem}</p>}
      <button
        className="cta"
        type="submit"
        disabled={action.busy !== null || code.length !== 6 || (asking && !agreed)}
      >
        {asking ? '가입하기' : '확인'}
      </button>
    </form>
  );
}
