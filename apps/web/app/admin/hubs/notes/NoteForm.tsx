'use client';

import { type FormEvent, useState } from 'react';
import type { AppNote } from '../../../_hub/types';
import { noteLines } from './note-words';

/** 서버의 한도 (AppNote.LINES_MAX · LINE_MAX) */
const LINES_MAX = 12;
const LINE_MAX = 200;

/** 사용법 고치기: 한 줄에 하나씩. onSave는 저장했으면 true */
export function NoteForm({
  note,
  busy,
  onSave,
  onClose,
}: {
  note: AppNote;
  busy: boolean;
  onSave: (lines: string[], revision: number) => Promise<boolean>;
  onClose: () => void;
}) {
  const [text, setText] = useState(note.lines.join('\n'));
  // 고치기 시작한 버전. 그사이 바뀌어 거절되면 위에 보이는 지금 버전을 바탕으로 다시 저장한다
  const [base, setBase] = useState<number | null>(note.revision);
  const lines = noteLines(text);
  const over = lines.length > LINES_MAX || lines.some((line) => line.length > LINE_MAX);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (await onSave(lines, base ?? note.revision)) onClose();
    else setBase(null);
  };
  return (
    <form className="note-form" onSubmit={submit}>
      <label className="note" htmlFor="note-lines">
        한 줄에 하나씩 {LINES_MAX}줄까지
      </label>
      <textarea
        id="note-lines"
        className="input"
        rows={Math.min(LINES_MAX, Math.max(5, lines.length + 1))}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="row">
        <span className={over ? 'error' : 'note'}>
          {over ? `${LINES_MAX}줄 · 한 줄 ${LINE_MAX}자까지 적을 수 있어요` : `${lines.length}줄`}
        </span>
        <button type="button" className="ghost small" onClick={onClose}>
          취소
        </button>
        <button
          type="submit"
          className="cta small fit"
          disabled={busy || over || lines.length === 0}
        >
          저장하고 고정
        </button>
      </div>
    </form>
  );
}
