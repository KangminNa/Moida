'use client';

import Link from 'next/link';
import { useAppNotes } from '../../../_hub/live';
import { useAction } from '../../../_lib/use-action';
import { HUB_NOTES_HREF } from '../../menu';
import '../hubs.css';
import { NoteDetail } from './NoteDetail';
import { noteMarks, noteName, notePlace } from './note-words';

// 사용법 (V3b 2026-12-22): 앱마다, 브라우저 안은 사이트마다 하나. 일이 끝나면 서버 러너가 새로 안 것만 정리한다.
// 사람은 고치기 · 끄기 · 버전 고르기를 한다 (지우기 없음, 버전은 쌓이기만)
export function NotesPanel({ picked }: { picked: string | null }) {
  const notes = useAppNotes();
  const action = useAction();
  const list = notes.data?.notes ?? [];
  const one = list.find((n) => n.id === picked) ?? null;
  const error = action.problem ?? notes.error;

  if (notes.data === null)
    return error ? (
      <p className="error">{error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  return (
    <div className={picked ? 'split hubs picked' : 'split hubs'}>
      <div className="split-list">
        <header className="page-head">
          <h1>사용법</h1>
          <span className="note">{list.length}개</span>
        </header>
        <p className="note">
          Moda가 화면을 보며 일할 때 참고하는 글이에요. 일이 끝나면 새로 안 것을 정리해 다음에 써요
        </p>
        {list.length === 0 ? (
          <p className="note rows-empty">아직 없음. 컴퓨터에 일을 맡기면 하나씩 생겨요</p>
        ) : (
          <ul className="list book-list" aria-label="사용법 목록">
            {list.map((n) => (
              <li key={n.id}>
                <Link
                  className={n.id === one?.id ? 'row on' : 'row'}
                  href={`${HUB_NOTES_HREF}?note=${n.id}`}
                >
                  <b>{noteName(n)}</b>
                  <span className="note">{notePlace(n)}</span>
                  {noteMarks(n).map((m) => (
                    <span key={m.text} className={m.strong ? 'pill strong' : 'pill'}>
                      {m.text}
                    </span>
                  ))}
                </Link>
                <p className="note">
                  {n.lines.length}줄 · {n.uses}번 참고 · 실패 {n.fails}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="split-detail">
        <Link className="ghost split-back" href={HUB_NOTES_HREF}>
          ← 사용법
        </Link>
        {error && <p className="error">{error}</p>}
        {one ? (
          <NoteDetail key={one.id} note={one} action={action} reload={notes.reload} />
        ) : (
          <p className="note rows-empty">
            {picked && list.length > 0 ? '찾을 수 없는 사용법이에요' : '고르면 글과 버전이 보여요'}
          </p>
        )}
      </div>
    </div>
  );
}
