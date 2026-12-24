'use client';

import { useState } from 'react';
import { useAppNoteRevisions } from '../../../_hub/live';
import type { AppNote } from '../../../_hub/types';
import { api } from '../../../_lib/client-api';
import type { Action } from '../../../_lib/use-action';
import { NoteForm } from './NoteForm';
import { NoteHead, noteTurns } from './NoteHead';
import { NoteRevisions } from './NoteRevisions';
import { noteEffect, noteName, notePlace } from './note-words';

/** 앱 전체의 사용법 하나: 지금 글 · 고치기 · 끄기 · 효과 · 버전 */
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
  const turns = noteTurns({ path, name: `${noteName(note)} 사용법을`, one: note }, action, again);

  const save = async (lines: string[], revision: number) => {
    const reply = await action.run(`save:${note.id}`, () => api('PUT', path, { lines, revision }), {
      done: '저장하고 고정했어요',
      reload: again,
    });
    return reply?.ok === true;
  };

  return (
    <div className="panel">
      <NoteHead
        title={noteName(note)}
        place={`${notePlace(note)} · 앱 전체`}
        one={note}
        busy={busy}
        editing={editing}
        turns={turns}
        onEdit={() => setEditing(true)}
      />
      <NoteLines lines={note.lines} label="지금 사용법" />
      {editing && (
        <NoteForm note={note} busy={busy} onSave={save} onClose={() => setEditing(false)} />
      )}
      <dl className="note-effect">
        <dt>사용법을 보고</dt>
        <dd>{noteEffect(note.withNote)}</dd>
        <dt>사용법 없이</dt>
        <dd>{noteEffect(note.withoutNote)}</dd>
      </dl>
      <NoteRevisions
        rows={
          revisions.data?.revisions.map((r) => ({
            ...r,
            label: `글 ${r.lines.length}줄`,
            body: <NoteLines lines={r.lines} />,
          })) ?? null
        }
        error={revisions.error}
        now={note.revision}
        busy={busy}
        onPick={turns.pick}
      />
    </div>
  );
}

function NoteLines({ lines, label }: { lines: readonly string[]; label?: string }) {
  return (
    <ul className="note-lines" aria-label={label}>
      {lines.map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}
