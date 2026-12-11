'use client';

import Link from 'next/link';
import type { DriveFile, DriveFolder } from '../../_drive/types';
import { ago } from '../../_lib/time-ago';
import { bytes } from '../../_task/labels';
import { Icon } from '../../_ui/Icon';
import { NewTabLink } from '../../_ui/NewTabLink';
import { DRIVE_HREF } from '../menu';
import { DriveMoveForm, type DrivePlace } from './DriveMoveForm';
import { DriveNameForm } from './DriveNameForm';

/** 줄 하나: 폴더나 파일 */
export type DriveTarget = { kind: 'folder'; row: DriveFolder } | { kind: 'file'; row: DriveFile };
/** 열어 둔 줄의 칸: 이름 바꾸기 · 옮기기 */
export type DriveEditing = { id: string; mode: 'name' | 'move' } | null;

/** 파일 내용의 주소 (rev 없으면 마지막 버전, inline이면 새 탭에서 보기) */
export const contentHref = (id: string, rev?: number, inline = false) =>
  `/api/drive/files/${id}/content${rev ? `?rev=${rev}` : ''}${inline ? `${rev ? '&' : '?'}inline=1` : ''}`;

// 폴더 안의 줄 (D1): 폴더 먼저, 그다음 파일. 줄마다 이름 바꾸기 · 옮기기 · 휴지통으로. 쓰기는 패널이 돌린다
export function DriveRows({
  folders,
  files,
  editing,
  placesFor,
  busy,
  problem,
  onEdit,
  onRename,
  onMove,
  onTrash,
  onOpenFile,
}: {
  folders: readonly DriveFolder[];
  files: readonly DriveFile[];
  editing: DriveEditing;
  /** 이 줄을 옮길 수 있는 곳 */
  placesFor: (t: DriveTarget) => readonly DrivePlace[];
  busy: string | null;
  problem: string | null;
  onEdit: (editing: DriveEditing) => void;
  onRename: (t: DriveTarget, name: string) => Promise<boolean>;
  onMove: (t: DriveTarget, placeId: string | null) => Promise<boolean>;
  onTrash: (t: DriveTarget) => void;
  onOpenFile: (id: string) => void;
}) {
  const targets: DriveTarget[] = [
    ...folders.map((row) => ({ kind: 'folder' as const, row })),
    ...files.map((row) => ({ kind: 'file' as const, row })),
  ];
  if (targets.length === 0) return <p className="rows-empty">비어 있음 · 파일을 끌어다 놓으세요</p>;

  return (
    <ul className="list" aria-label="폴더 안">
      {targets.map((t) => {
        const close = () => onEdit(null);
        const open = editing?.id === t.row.id ? editing.mode : null;
        return (
          <li key={t.row.id} className="list-cell drive-row">
            <div className="item-main">
              {t.kind === 'folder' ? (
                <Link href={`${DRIVE_HREF}?folder=${t.row.id}`} className="drive-name">
                  <Icon name="folder" />
                  <b>{t.row.name}</b>
                </Link>
              ) : (
                <button type="button" className="drive-name" onClick={() => onOpenFile(t.row.id)}>
                  <Icon name={t.row.kind === 'doc' ? 'post' : 'box'} />
                  <b>{t.row.name}</b>
                </button>
              )}
              <small>
                {t.kind === 'file'
                  ? `${t.row.kind === 'doc' ? '문서' : bytes(t.row.size)} · 버전 ${t.row.revision} · ${ago(t.row.updatedAt)}`
                  : `폴더 · ${ago(t.row.updatedAt)}`}
                {t.kind === 'folder' && t.row.projectId ? ' · 프로젝트 폴더' : ''}
              </small>
            </div>
            <div className="row">
              {t.kind === 'file' &&
                (t.row.canInline ? (
                  <NewTabLink className="ghost small" href={contentHref(t.row.id, undefined, true)}>
                    열기
                  </NewTabLink>
                ) : (
                  <a className="ghost small" href={contentHref(t.row.id)} download>
                    받기
                  </a>
                ))}
              <button
                type="button"
                className="ghost small"
                onClick={() => onEdit({ id: t.row.id, mode: 'name' })}
              >
                이름 바꾸기
              </button>
              <button
                type="button"
                className="ghost small"
                onClick={() => onEdit({ id: t.row.id, mode: 'move' })}
              >
                옮기기
              </button>
              <button
                type="button"
                className="ghost small"
                disabled={busy === t.row.id}
                onClick={() => onTrash(t)}
              >
                휴지통으로
              </button>
            </div>
            {open === 'name' && (
              <DriveNameForm
                initial={t.row.name}
                label="저장"
                busy={busy === t.row.id}
                problem={problem}
                onSubmit={(name) => onRename(t, name)}
                onClose={close}
              />
            )}
            {open === 'move' && (
              <DriveMoveForm
                places={placesFor(t)}
                current={t.kind === 'folder' ? t.row.parentId : t.row.folderId}
                busy={busy === t.row.id}
                problem={problem}
                onSubmit={(placeId) => onMove(t, placeId)}
                onClose={close}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
