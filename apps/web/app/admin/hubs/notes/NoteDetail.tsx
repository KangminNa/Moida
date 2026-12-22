'use client';

import { useState } from 'react';
import { useAppNoteRevisions } from '../../../_hub/live';
import type { AppNote } from '../../../_hub/types';
import { api } from '../../../_lib/client-api';
import { ago } from '../../../_lib/time-ago';
import type { Action } from '../../../_lib/use-action';
import { NoteForm } from './NoteForm';
import { noteEffect, noteMarks, noteName, notePlace } from './note-words';

const BY_LABEL: Record<string, string> = { moda: 'Moda', human: '사람' };

/** 사용법 하나: 지금 글 · 고치기 · 끄기 · 효과 · 버전 */
export function NoteDetail({
  note,
  action,
  reload,
}: {
  note: AppNote;
  action: Action;
  reload: () => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const revisions = useAppNoteRevisions(note.id);
  const busy = action.busy !== null;
  const path = `/api/app-notes/${note.id}`;
  const again = () => Promise.all([reload(), revisions.reload()]);

  const save = async (lines: string[], revision: number) => {
    const reply = await action.run(`save:${note.id}`, () => api('PUT', path, { lines, revision }), {
      done: '저장하고 고정했어요',
      reload: again,
    });
    return reply?.ok === true;
  };
  const turn = () => {
    if (
      !note.disabled &&
      !window.confirm(`${noteName(note)} 사용법을 끌까요? 참고하지도 배우지도 않아요`)
    )
      return;
    void action.run(`turn:${note.id}`, () => api('POST', `${path}/state`, { on: note.disabled }), {
      done: note.disabled ? '켰어요' : '껐어요',
      reload: again,
    });
  };
  const pick = (revision: number | null) =>
    void action.run(`pick:${note.id}`, () => api('POST', `${path}/state`, { pick: revision }), {
      done: revision === null ? '고정을 풀었어요' : `v${revision}로 고정했어요`,
      reload: again,
    });

  return (
    <div className="panel">
      <header className="row">
        <b>{noteName(note)}</b>
        <span className="note">{notePlace(note)}</span>
        {noteMarks(note).map((m) => (
          <span key={m.text} className={m.strong ? 'pill strong' : 'pill'}>
            {m.text}
          </span>
        ))}
        {!editing && (
          <button type="button" className="ghost small" onClick={() => setEditing(true)}>
            고치기
          </button>
        )}
        <button type="button" className="ghost small" disabled={busy} onClick={turn}>
          {note.disabled ? '켜기' : '끄기'}
        </button>
        {note.pinned && (
          <button type="button" className="ghost small" disabled={busy} onClick={() => pick(null)}>
            고정 풀기
          </button>
        )}
      </header>
      <ul className="note-lines" aria-label="지금 사용법">
        {note.lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {editing && (
        <NoteForm note={note} busy={busy} onSave={save} onClose={() => setEditing(false)} />
      )}
      <dl className="note-effect">
        <dt>사용법을 보고</dt>
        <dd>{noteEffect(note.withNote)}</dd>
        <dt>사용법 없이</dt>
        <dd>{noteEffect(note.withoutNote)}</dd>
      </dl>
      <h2>버전</h2>
      {revisions.error && <p className="error">{revisions.error}</p>}
      {revisions.data === null ? (
        <p className="label-mono loading">불러오는 중…</p>
      ) : (
        <ul className="list book-list" aria-label="버전">
          {revisions.data.revisions.map((r) => (
            <li key={r.revision}>
              <div className="row">
                <b>v{r.revision}</b>
                <span className="note">
                  {BY_LABEL[r.by] ?? r.by} · {ago(r.createdAt)}
                </span>
                {r.revision === note.revision ? (
                  <span className="pill">지금</span>
                ) : (
                  <button
                    type="button"
                    className="ghost small"
                    disabled={busy}
                    onClick={() => pick(r.revision)}
                  >
                    이 버전으로
                  </button>
                )}
              </div>
              {r.note && <p className="note">{r.note}</p>}
              {r.revision !== note.revision && (
                <details>
                  <summary className="note">글 {r.lines.length}줄</summary>
                  <ul className="note-lines">
                    {r.lines.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="note">고정하면 새로 배운 것은 버전으로 쌓이기만 하고 지금 글은 바뀌지 않아요</p>
    </div>
  );
}
