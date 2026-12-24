'use client';

import { api } from '../../../_lib/client-api';
import type { Action } from '../../../_lib/use-action';
import { type NoteState, noteMarks } from './note-words';

type One = NoteState & { readonly id: string };

/** 끄기 · 켜기 · 버전 고르기 · 고정 풀기. 앱 전체의 사용법과 기능 카드가 같다 */
export function noteTurns(
  { path, name, one }: { path: string; name: string; one: One },
  action: Action,
  reload: () => Promise<unknown>,
) {
  const put = (kind: string, body: object, done: string) =>
    void action.run(`${kind}:${one.id}`, () => api('POST', `${path}/state`, body), {
      done,
      reload,
    });
  return {
    turn: () => {
      if (!one.disabled && !window.confirm(`${name} 끌까요? 참고하지도 배우지도 않아요`)) return;
      put('turn', { on: one.disabled }, one.disabled ? '켰어요' : '껐어요');
    },
    pick: (revision: number | null) =>
      put(
        'pick',
        { pick: revision },
        revision === null ? '고정을 풀었어요' : `v${revision}로 고정했어요`,
      ),
  };
}

/** 이름 · 표시 · 단추 */
export function NoteHead({
  title,
  place,
  one,
  busy,
  editing,
  turns,
  onEdit,
}: {
  title: string;
  place: string;
  one: One;
  busy: boolean;
  editing: boolean;
  turns: ReturnType<typeof noteTurns>;
  onEdit: () => void;
}) {
  return (
    <header className="row">
      <b>{title}</b>
      <span className="note">{place}</span>
      {noteMarks(one).map((m) => (
        <span key={m.text} className={m.strong ? 'pill strong' : 'pill'}>
          {m.text}
        </span>
      ))}
      {!editing && (
        <button type="button" className="ghost small" onClick={onEdit}>
          고치기
        </button>
      )}
      <button type="button" className="ghost small" disabled={busy} onClick={turns.turn}>
        {one.disabled ? '켜기' : '끄기'}
      </button>
      {one.pinned && (
        <button
          type="button"
          className="ghost small"
          disabled={busy}
          onClick={() => turns.pick(null)}
        >
          고정 풀기
        </button>
      )}
    </header>
  );
}
