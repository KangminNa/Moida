'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { ago } from '../../../_lib/time-ago';

const BY_LABEL: Record<string, string> = { moda: 'Moda', human: '사람' };

export interface RevisionRow {
  readonly revision: number;
  readonly by: string;
  readonly note: string;
  readonly createdAt: string;
  /** 접어 두는 글과 그 이름 */
  readonly label: string;
  readonly body: ReactNode;
  /** 배운 일 */
  readonly from?: { readonly goal: string; readonly taskId: string | null } | null;
}

/** 버전 목록. rows가 null이면 아직 읽는 중 */
export function NoteRevisions({
  rows,
  error,
  now,
  busy,
  onPick,
}: {
  rows: readonly RevisionRow[] | null;
  error: string | null;
  now: number;
  busy: boolean;
  onPick: (revision: number) => void;
}) {
  return (
    <>
      <h2>버전</h2>
      {error && <p className="error">{error}</p>}
      {rows === null ? (
        <p className="label-mono loading">불러오는 중…</p>
      ) : (
        <ul className="list book-list" aria-label="버전">
          {rows.map((r) => (
            <li key={r.revision}>
              <div className="row">
                <b>v{r.revision}</b>
                <span className="note">
                  {BY_LABEL[r.by] ?? r.by} · {ago(r.createdAt)}
                </span>
                {r.revision === now ? (
                  <span className="pill">지금</span>
                ) : (
                  <button
                    type="button"
                    className="ghost small"
                    disabled={busy}
                    onClick={() => onPick(r.revision)}
                  >
                    이 버전으로
                  </button>
                )}
              </div>
              {r.note && <p className="note">{r.note}</p>}
              {r.from && (
                <p className="note">
                  배운 일:{' '}
                  {r.from.taskId ? (
                    <Link href={`/admin/tasks/${r.from.taskId}`}>{r.from.goal}</Link>
                  ) : (
                    r.from.goal
                  )}
                </p>
              )}
              {r.revision !== now && (
                <details>
                  <summary className="note">{r.label}</summary>
                  {r.body}
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="note">고정하면 새로 배운 것은 버전으로 쌓이기만 하고 지금 글은 바뀌지 않아요</p>
    </>
  );
}
