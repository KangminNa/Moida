'use client';

import { type FormEvent, useState } from 'react';
import { SaveButton } from '../_ui/SaveButton';

/** 요청 길이 (서버 RoomRequest.BODY_MAX) */
const BODY_MAX = 2000;

/** 회원의 새 요청 (W3b): 무엇을 바라는지와 대상 결과물(고르면 그 마지막 버전). 보내면 패널이 key로 새로 만든다 */
export function RequestForm({
  targets,
  busy,
  saved,
  problem,
  onSubmit,
}: {
  /** 고를 수 있는 결과물: 제목과 마지막 버전의 id */
  targets: readonly { title: string; versionId: string }[];
  busy: boolean;
  saved: boolean;
  problem: string | null;
  onSubmit: (request: { body: string; itemVersionId: string | null }) => void;
}) {
  const [body, setBody] = useState('');
  const [target, setTarget] = useState('');
  const text = body.trim();

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit({ body: text, itemVersionId: target === '' ? null : target });
  }

  return (
    <form className="stack" onSubmit={submit} aria-label="요청하기">
      <textarea
        className="input"
        rows={3}
        value={body}
        maxLength={BODY_MAX}
        placeholder="바라는 것 (관리자가 승인하면 Moda 에이전트가 맡아요)"
        aria-label="요청"
        onChange={(e) => setBody(e.target.value)}
      />
      <div className="row">
        <select
          className="input"
          value={target}
          aria-label="대상"
          onChange={(e) => setTarget(e.target.value)}
        >
          <option value="">작업 전체</option>
          {targets.map((t) => (
            <option key={t.versionId} value={t.versionId}>
              {t.title}
            </option>
          ))}
        </select>
        <SaveButton busy={busy} saved={saved} label="요청" disabled={text === ''} />
      </div>
      {problem && <p className="error">{problem}</p>}
    </form>
  );
}
