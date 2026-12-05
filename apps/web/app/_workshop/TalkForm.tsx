'use client';

import { type FormEvent, useState } from 'react';
import { SaveButton } from '../_ui/SaveButton';

/** 말 하나의 길이 (서버 TalkInput) */
const TEXT_MAX = 2000;

/** 회원의 말 하나 (W3c). 보내면 패널이 key로 새로 만든다 */
export function TalkForm({
  busy,
  working,
  problem,
  onSubmit,
}: {
  busy: boolean;
  /** Moda 에이전트가 일하는 중 (보내는 말은 덧붙인 말이 된다) */
  working: boolean;
  problem: string | null;
  onSubmit: (text: string) => void;
}) {
  const [text, setText] = useState('');
  const said = text.trim();

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit(said);
  }

  return (
    <form className="stack" onSubmit={submit} aria-label="말하기">
      <textarea
        className="input"
        rows={3}
        value={text}
        maxLength={TEXT_MAX}
        placeholder={working ? '일하는 중에 덧붙일 말' : '이 작업에 대해 묻거나 맡길 것'}
        aria-label="메시지"
        onChange={(e) => setText(e.target.value)}
      />
      <div className="row">
        <SaveButton busy={busy} saved={false} label="보내기" disabled={said === ''} />
      </div>
      {problem && <p className="error">{problem}</p>}
    </form>
  );
}
