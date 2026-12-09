'use client';

import { type FormEvent, useId, useState } from 'react';
import { PENPOT_ROLE_LABELS, type PenpotRole } from './penpot-roles';

/** 보낼 것 (POST api/rooms/:id/penpot/invites) */
export interface PenpotInviteBody {
  email: string;
  role: PenpotRole;
}

// Penpot 팀에 초대 (2026-12-09): 메일 주소 · 역할. 보낼 본문만 만들고 부르기는 패널이 한다
export function PenpotInviteForm({
  busy,
  problem,
  onSubmit,
}: {
  busy: boolean;
  problem: string | null;
  onSubmit: (body: PenpotInviteBody) => Promise<boolean>;
}) {
  const id = useId();
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<PenpotRole>('editor');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (await onSubmit({ email: email.trim(), role })) setEmail('');
  }

  return (
    <form className="row" onSubmit={submit}>
      <label className="field" htmlFor={`${id}-email`}>
        <span>메일 주소</span>
        <input
          id={`${id}-email`}
          className="input"
          type="email"
          required
          maxLength={254}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      <label className="field" htmlFor={`${id}-role`}>
        <span>역할</span>
        <select
          id={`${id}-role`}
          className="input"
          value={role}
          onChange={(e) => setRole(e.target.value === 'viewer' ? 'viewer' : 'editor')}
        >
          <option value="editor">{PENPOT_ROLE_LABELS.editor}</option>
          <option value="viewer">{PENPOT_ROLE_LABELS.viewer}</option>
        </select>
      </label>
      <button type="submit" className="cta small" disabled={busy || email.trim() === ''}>
        {busy ? '초대 중…' : '초대'}
      </button>
      {problem && <p className="error">{problem}</p>}
    </form>
  );
}
