'use client';

import { useState } from 'react';
import type { TermsNow } from '../../../_search/types';
import { SaveButton } from '../../../_ui/SaveButton';

type Kind = 'terms' | 'privacy';
/** 보낼 본문 (requestId는 패널이 붙인다) */
export type TermDraft = { kind: Kind; body: string };

export const TERM_NAMES: Record<Kind, string> = {
  terms: '이용약관',
  privacy: '개인정보처리방침',
};

// 약관 새 버전 칸: 지금 버전을 바탕으로 고쳐 새 버전을 쓴다 (버전은 추가만, 지난 버전은 남는다)
export function TermForm({
  now,
  busy,
  saved,
  onSubmit,
}: {
  now: TermsNow;
  busy: boolean;
  saved: boolean;
  onSubmit: (draft: TermDraft) => void;
}) {
  const [kind, setKind] = useState<Kind>('terms');
  const [body, setBody] = useState(now.terms?.body ?? '');

  function pick(next: Kind) {
    setKind(next);
    setBody(now[next]?.body ?? '');
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    onSubmit({ kind, body });
  }

  return (
    <form className="form" onSubmit={submit}>
      <label className="field">
        <span>종류</span>
        <select className="input" value={kind} onChange={(e) => pick(e.target.value as Kind)}>
          {(Object.keys(TERM_NAMES) as Kind[]).map((k) => (
            <option key={k} value={k}>
              {TERM_NAMES[k]}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>본문</span>
        <textarea
          className="input"
          rows={12}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          required
        />
        <small>
          새 버전을 쓰면 이미 가입한 사람은 그대로, 새로 가입하는 사람은 새 버전에 동의해요
        </small>
      </label>
      <SaveButton busy={busy} saved={saved} label="새 버전 쓰기" />
    </form>
  );
}
