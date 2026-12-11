'use client';

import { useDriveTrash } from '../../_drive/live';
import { api } from '../../_lib/client-api';
import { ago } from '../../_lib/time-ago';
import { useAction } from '../../_lib/use-action';
import { bytes } from '../../_task/labels';
import { Icon } from '../../_ui/Icon';

const CONFLICT = '이미 바뀌었어요. 최신 내용을 다시 읽었어요';

// 휴지통 (D1): 보낸 폴더 · 파일(새것부터 200개). 아주 지우는 길은 없고 복원만 있다.
// 위 폴더가 휴지통에 있으면 복원은 404, 같은 이름이 생겼으면 409로 서버가 까닭을 보인다
export function DriveTrashPanel({ onRestored }: { onRestored: () => unknown }) {
  const trash = useDriveTrash();
  const act = useAction();
  const reload = () => Promise.all([trash.reload(), onRestored()]);
  const t = trash.data;
  const lines = t
    ? [
        ...t.folders.map((f) => ({
          id: f.id,
          name: f.name,
          version: f.version,
          at: f.deletedAt,
          folder: true,
          size: 0,
        })),
        ...t.files.map((f) => ({
          id: f.id,
          name: f.name,
          version: f.version,
          at: f.deletedAt,
          folder: false,
          size: f.size,
        })),
      ].toSorted((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))
    : null;

  function restore(line: { id: string; name: string; version: number; folder: boolean }) {
    const path = line.folder ? `/api/drive/folders/${line.id}` : `/api/drive/files/${line.id}`;
    void act.run(line.id, () => api('POST', `${path}/restore`, { version: line.version }), {
      done: `${line.name} 복원`,
      reload,
      conflict: CONFLICT,
    });
  }

  return (
    <section className="drive-main" aria-label="휴지통">
      <header className="page-head">
        <h1>휴지통</h1>
      </header>
      <p className="note">휴지통의 파일도 백업 zip에 들어가요. 아주 지우는 길은 없어요</p>
      {act.problem && <p className="error">{act.problem}</p>}
      {trash.error && <p className="error">{trash.error}</p>}
      {lines === null ? (
        !trash.error && <p className="label-mono loading">불러오는 중…</p>
      ) : lines.length === 0 ? (
        <p className="rows-empty">휴지통 비어 있음</p>
      ) : (
        <ul className="list" aria-label="휴지통">
          {lines.map((line) => (
            <li key={line.id} className="list-cell drive-row">
              <div className="item-main">
                <span className="drive-name">
                  <Icon name={line.folder ? 'folder' : 'post'} />
                  <b>{line.name}</b>
                </span>
                <small>
                  {line.folder ? '폴더' : bytes(line.size)}
                  {line.at ? ` · ${ago(line.at)} 보냄` : ''}
                </small>
              </div>
              <button
                type="button"
                className="ghost small"
                disabled={act.busy === line.id}
                onClick={() => restore(line)}
              >
                복원
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
