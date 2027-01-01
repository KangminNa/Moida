'use client';

import Link from 'next/link';
import { useState } from 'react';
import { api } from '../../_lib/client-api';
import { type Action, useAction } from '../../_lib/use-action';
import { NOTE_ENDED, NOTE_KIND } from '../../_session/labels';
import { useSessionNotes } from '../../_session/live';
import type { SessionNote, SessionNotes as SessionNotesData } from '../../_session/types';
import { SaveButton } from '../../_ui/SaveButton';
import './session-notes.css';

// 세션의 결론 (docs/세션.md 13장): AI가 뽑은 여덟 줄까지. 누르면 근거 회차부터 읽고, 틀리면 고치거나 끈다
export function SessionNotes({ id, onRead }: { id: string; onRead: (from: number) => void }) {
  const notes = useSessionNotes(id);
  const action = useAction();
  if (notes.error) return <p className="error">{notes.error}</p>;
  if (!notes.data || notes.data.notes.length === 0) return null;
  const { editable, notes: rows } = notes.data;
  return (
    <section className="session-notes" aria-label="결론">
      <h2 className="label-mono">결론 {rows.filter((r) => r.on).length}</h2>
      <p className="note">
        AI가 뽑은 요약이에요. 다음 대화에 원래 대화와 함께 붙어요. 틀린 줄은 고치거나 꺼 주세요
      </p>
      {action.problem && <p className="error">{action.problem}</p>}
      <ul>
        {rows.map((r) => (
          <NoteRow
            key={r.id}
            note={r}
            editable={editable}
            action={action}
            reload={notes.reload}
            onRead={onRead}
          />
        ))}
      </ul>
    </section>
  );
}

function NoteRow({
  note,
  editable,
  action,
  reload,
  onRead,
}: {
  note: SessionNote;
  editable: boolean;
  action: Action;
  reload: () => unknown;
  onRead: (from: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const busy = action.busy === note.id;
  const send = (body: { text: string } | { on: boolean }, done: string) =>
    action.run(
      note.id,
      () =>
        api<SessionNotesData>('PATCH', `/api/session-notes/${note.id}`, {
          requestId: crypto.randomUUID(),
          version: note.version,
          ...body,
        }),
      { done, reload, conflict: '그사이 바뀌었어요. 다시 확인해 주세요' },
    );

  if (draft !== null)
    return (
      <li>
        <form
          className="session-note-edit"
          onSubmit={async (e) => {
            e.preventDefault();
            const reply = await send({ text: draft }, '고쳤어요');
            if (reply?.ok) setDraft(null);
          }}
        >
          <input
            aria-label="결론 글"
            value={draft}
            maxLength={300}
            required
            onChange={(e) => setDraft(e.target.value)}
          />
          <SaveButton busy={busy} saved={false} disabled={draft.trim() === ''} />
          <button type="button" className="ghost" onClick={() => setDraft(null)}>
            취소
          </button>
        </form>
      </li>
    );
  return (
    <li className={note.on ? undefined : 'off'}>
      <span className="pill">{NOTE_KIND[note.kind]}</span>
      <button
        type="button"
        className="session-note-text"
        title={`${note.n}회차부터 읽기`}
        disabled={note.line === null}
        onClick={() => note.line !== null && onRead(note.line)}
      >
        {note.text}
        <small className="note">
          {' '}
          {note.n}회차{note.byPerson && ' · 직접 고침'}
          {!note.on && !note.ended && ' · 꺼짐'}
        </small>
      </button>
      {note.ended && <EndedAt ended={note.ended} />}
      {editable && (
        <span className="session-note-acts">
          {note.on && (
            <button type="button" className="ghost small" onClick={() => setDraft(note.text)}>
              고치기
            </button>
          )}
          <button
            type="button"
            className="ghost small"
            disabled={busy}
            onClick={() => void send({ on: !note.on }, note.on ? '껐어요' : '켰어요')}
          >
            {note.on ? '끄기' : '켜기'}
          </button>
        </span>
      )}
    </li>
  );
}

/** 다른 세션에서 끝난 일: 누르면 끝난 대목부터 읽는다 */
function EndedAt({ ended }: { ended: NonNullable<SessionNote['ended']> }) {
  const from = ended.line === null ? '' : `?from=${ended.line}`;
  const day = ended.at
    ? `${new Date(ended.at).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' })} `
    : '';
  return (
    <Link
      className="session-note-ended"
      href={`/admin/sessions/${ended.sessionId}${from}`}
      title={ended.title ?? undefined}
    >
      {NOTE_ENDED[ended.how]} · {day}세션 {ended.n}회차
    </Link>
  );
}
