'use client';

import Link from 'next/link';
import { useRef } from 'react';
import { useDriveList } from '../../../_drive/live';
import type { DriveFolder } from '../../../_drive/types';
import { api } from '../../../_lib/client-api';
import { ago } from '../../../_lib/time-ago';
import { useAction } from '../../../_lib/use-action';
import { bytes } from '../../../_task/labels';
import { Icon } from '../../../_ui/Icon';
import { DRIVE_HREF } from '../../menu';

/** 칸에 보이는 파일 수 (나머지는 파일 화면에서) */
const SHOWN = 5;

// 프로젝트의 폴더 칸 (D1, 2026-12-11): 프로젝트마다 폴더 하나(맨 위, 프로젝트 이름). 없으면 "폴더 만들기",
// 있으면 최근 파일 몇 개와 파일 화면으로 가는 링크. 프로젝트 폴더는 백업에서 프로젝트와의 연결만 빠진다
export function ProjectDriveBox({
  projectId,
  projectName,
  open,
}: {
  projectId: string;
  projectName: string;
  open: boolean;
}) {
  const list = useDriveList(null, projectId);
  const act = useAction();
  /** 다시 눌러도 폴더는 하나 */
  const requestId = useRef(crypto.randomUUID());
  const d = list.data;

  function create() {
    void act.run(
      'create',
      () =>
        api<DriveFolder>('POST', '/api/drive/folders', {
          requestId: requestId.current,
          parentId: null,
          name: projectName,
          projectId,
        }),
      { done: `${projectName} 폴더 만듦`, reload: list.reload },
    );
  }

  return (
    <section className="drive-box" aria-label="폴더">
      <header className="row">
        <b>
          <Icon name="folder" /> 폴더
        </b>
        {d?.folder && <Link href={`${DRIVE_HREF}?folder=${d.folder.id}`}>파일에서 열기</Link>}
      </header>
      {act.problem && <p className="error">{act.problem}</p>}
      {list.error ? (
        <p className="error">{list.error}</p>
      ) : !d ? (
        <p className="label-mono loading">불러오는 중…</p>
      ) : d.missing ? (
        <p className="note">
          폴더 없음
          {open && (
            <>
              {' · '}
              <button
                type="button"
                className="ghost small"
                disabled={act.busy !== null}
                onClick={create}
              >
                폴더 만들기
              </button>
            </>
          )}
        </p>
      ) : d.files.length + d.folders.length === 0 ? (
        <p className="rows-empty">비어 있음</p>
      ) : (
        <ul className="list">
          {[...d.files]
            .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .slice(0, SHOWN)
            .map((f) => (
              <li key={f.id} className="list-cell">
                <Link href={`${DRIVE_HREF}?folder=${f.folderId}&file=${f.id}`}>{f.name}</Link>
                <small>
                  {' '}
                  {bytes(f.size)} · {ago(f.updatedAt)}
                </small>
              </li>
            ))}
          {d.folders.length > 0 && <li className="list-cell note">폴더 {d.folders.length}개</li>}
        </ul>
      )}
    </section>
  );
}
