'use client';

import { type FormEvent, useState } from 'react';
import { SaveButton } from '../../../_ui/SaveButton';

/** 서버 WorkItemSpec.BODY_MAX와 같다 */
const BODY_MAX = 8000;

// 설계서의 새 판 (관리자, docs/운영.md D29 · P8): 고치면 새 판이 쌓인다. 관리자 판 위에 Moda가 고치려면 승인을 거친다.
// 처음 값은 마지막 판. 판이 바뀌면 패널이 key로 폼을 새로 만든다
export function WorkItemSpecForm({
  initial,
  busy,
  saved,
  problem,
  onSubmit,
}: {
  initial: string;
  busy: boolean;
  saved: boolean;
  problem: string | null;
  onSubmit: (body: string) => void;
}) {
  const [body, setBody] = useState(initial);
  const text = body.trim();

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit(text);
  }

  return (
    <form className="stack" onSubmit={submit} aria-label="설계서 고치기">
      <textarea
        className="input"
        aria-label="설계서"
        rows={14}
        maxLength={BODY_MAX}
        placeholder={'## 범위\n## 인터페이스\n## 데이터\n## 화면\n## 나눌 경로\n## 하지 않을 것'}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <div className="row">
        <small className="note">
          {body.length.toLocaleString()} / {BODY_MAX.toLocaleString()}자 · 관리자 판 위의 Moda
          수정은 승인으로 와요
        </small>
        <SaveButton
          busy={busy}
          saved={saved}
          disabled={text === '' || text === initial.trim()}
          label="새 판 저장"
        />
      </div>
      {problem && <p className="error">{problem}</p>}
    </form>
  );
}
