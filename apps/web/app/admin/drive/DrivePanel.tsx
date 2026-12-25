'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type DragEvent, useRef, useState } from 'react';
import { useDriveList, useDriveTree } from '../../_drive/live';
import type { DriveFile, DriveFolder } from '../../_drive/types';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { bytes, share } from '../../_task/labels';
import { Icon } from '../../_ui/Icon';
import { DRIVE_HREF } from '../menu';
import { DriveFilePanel } from './DriveFilePanel';
import { DriveNameForm } from './DriveNameForm';
import { type DriveEditing, DriveRows, type DriveTarget } from './DriveRows';
import { DriveTrashPanel } from './DriveTrashPanel';
import { DriveTree, placesOf, underOf } from './DriveTree';
import { useDriveUpload } from './drive-upload';
import './drive.css';

const CONFLICT = '이미 바뀌었어요. 최신 내용을 다시 읽었어요';
const NEW = 'new';
const NEW_DOC = 'new-doc';
type Adding = typeof NEW | typeof NEW_DOC;

/** 줄의 주소 (폴더 · 파일) */
const pathOf = (t: DriveTarget) =>
  t.kind === 'folder' ? `/api/drive/folders/${t.row.id}` : `/api/drive/files/${t.row.id}`;

// 파일 (D1, 2026-12-11): 왼쪽 폴더 나무 · 쓴 양, 오른쪽 폴더 안(경로 · 새 폴더 · 새 문서(D2) · 올리기 · 줄).
// 파일을 끌어다 놓으면 지금 폴더에 올라가고, 같은 이름이면 새 버전으로 올릴지 묻는다.
// 고른 폴더(?folder=) · 연 파일(?file=) · 휴지통(?trash=1)은 주소에 둔다 (뒤로 가기가 그것만 닫게)
export function DrivePanel({
  folderId,
  fileId,
  trash,
}: {
  folderId: string | null;
  fileId: string | null;
  trash: boolean;
}) {
  const router = useRouter();
  const tree = useDriveTree();
  const list = useDriveList(folderId);
  const act = useAction();
  const reload = () => Promise.all([list.reload(), tree.reload()]);
  const uploads = useDriveUpload(tree.data?.fileMaxBytes ?? null, reload);
  const [editing, setEditing] = useState<DriveEditing | Adding>(null);
  const [dragging, setDragging] = useState(false);
  /** 이 화면에서 연 파일이면 닫기는 뒤로, 주소로 바로 들어왔으면 바꿔치기 */
  const [openedHere, setOpenedHere] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const folders = tree.data?.folders ?? [];
  const here = list.data;
  const trail = here?.path ?? [];
  const folderHref = folderId ? `${DRIVE_HREF}?folder=${folderId}` : DRIVE_HREF;

  function edit(next: DriveEditing | Adding) {
    act.clear();
    setEditing(next);
  }

  async function createFolder(name: string, requestId: string) {
    const reply = await act.run(
      NEW,
      () => api<DriveFolder>('POST', '/api/drive/folders', { requestId, parentId: folderId, name }),
      { done: `${name} 폴더 추가`, reload },
    );
    return reply?.ok === true;
  }

  /** 새 문서 (D2): 만들면 바로 편집기로 연다 */
  async function createDoc(name: string, requestId: string) {
    const reply = await act.run(
      NEW_DOC,
      () => api<DriveFile>('POST', '/api/drive/docs', { requestId, folderId, name }),
      { done: `${name} 문서 추가`, reload },
    );
    if (reply?.ok) openFile(reply.data.id);
    return reply?.ok === true;
  }

  async function rename(t: DriveTarget, name: string) {
    const reply = await act.run(
      t.row.id,
      () => api('PATCH', pathOf(t), { version: t.row.version, name }),
      { done: `${name}(으)로 바꿈`, reload, conflict: CONFLICT },
    );
    return reply?.ok === true;
  }

  async function move(t: DriveTarget, placeId: string | null) {
    const key = t.kind === 'folder' ? 'parentId' : 'folderId';
    const reply = await act.run(
      t.row.id,
      () => api('PATCH', pathOf(t), { version: t.row.version, [key]: placeId }),
      { done: `${t.row.name} 옮김`, reload, conflict: CONFLICT },
    );
    return reply?.ok === true;
  }

  function trashOne(t: DriveTarget) {
    void act.run(t.row.id, () => api('POST', `${pathOf(t)}/trash`, { version: t.row.version }), {
      done: `${t.row.name} 휴지통으로 · 휴지통에서 복원할 수 있어요`,
      reload,
      conflict: CONFLICT,
    });
  }

  function openFile(id: string) {
    setOpenedHere(true);
    router.push(`${folderHref}${folderId ? '&' : '?'}file=${id}`);
  }
  function closeFile() {
    if (openedHere) router.back();
    else router.replace(folderHref);
    setOpenedHere(false);
  }

  function drop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    if (!here || trash) return;
    void uploads.upload([...event.dataTransfer.files], folderId, here.files);
  }

  const used = tree.data?.usedBytes ?? 0;
  const max = tree.data?.maxBytes ?? 0;
  const problem = act.problem ?? uploads.problem;

  return (
    <div className="drive">
      <aside className="drive-side">
        <DriveTree folders={folders} current={trash ? null : folderId} />
        <Link
          href={`${DRIVE_HREF}?trash=1`}
          className={trash ? 'drive-trash-link on' : 'drive-trash-link'}
        >
          <Icon name="x" />
          휴지통
        </Link>
        {tree.data && (
          <p className="note">
            {bytes(used)} / {bytes(max)} 씀 ({share(used, max)}) · 파일 하나{' '}
            {bytes(tree.data.fileMaxBytes)}까지
          </p>
        )}
        {tree.error && <p className="error">{tree.error}</p>}
      </aside>
      {trash ? (
        <DriveTrashPanel onRestored={reload} />
      ) : fileId ? (
        <DriveFilePanel
          id={fileId}
          fileMax={tree.data?.fileMaxBytes ?? null}
          reload={reload}
          onClose={closeFile}
        />
      ) : (
        <section
          className={dragging ? 'drive-main dragging' : 'drive-main'}
          aria-label="폴더 안"
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={drop}
        >
          <header className="page-head">
            <div className="page-title">
              {trail.length > 0 && (
                <nav className="drive-path" aria-label="경로">
                  <Link href={DRIVE_HREF}>내 파일</Link>
                  {trail.slice(0, -1).map((p) => (
                    <span key={p.id}>
                      {' / '}
                      <Link href={`${DRIVE_HREF}?folder=${p.id}`}>{p.name}</Link>
                    </span>
                  ))}
                </nav>
              )}
              <h1>{trail.at(-1)?.name ?? '내 파일'}</h1>
            </div>
            <div className="row">
              <button type="button" className="ghost small" onClick={() => edit(NEW)}>
                새 폴더
              </button>
              <button type="button" className="ghost small" onClick={() => edit(NEW_DOC)}>
                새 문서
              </button>
              <button
                type="button"
                className="cta small"
                disabled={!here || uploads.busy !== null}
                onClick={() => picker.current?.click()}
              >
                {uploads.busy ? '올리는 중' : '파일 올리기'}
              </button>
              <input
                ref={picker}
                type="file"
                multiple
                hidden
                onChange={(e) => {
                  const picked = [...(e.target.files ?? [])];
                  e.target.value = '';
                  if (here) void uploads.upload(picked, folderId, here.files);
                }}
              />
            </div>
          </header>
          {(editing === NEW || editing === NEW_DOC) && (
            <NewName
              key={editing}
              busy={act.busy === editing}
              problem={act.problem}
              onSubmit={editing === NEW ? createFolder : createDoc}
              onClose={() => edit(null)}
            />
          )}
          {problem && editing === null && <p className="error">{problem}</p>}
          {list.status === 404 ? (
            <p className="rows-empty">
              없거나 휴지통에 있는 폴더예요 · <Link href={DRIVE_HREF}>맨 위로</Link>
            </p>
          ) : list.error ? (
            <p className="error">{list.error}</p>
          ) : !here ? (
            <p className="label-mono loading">불러오는 중…</p>
          ) : (
            <DriveRows
              folders={here.folders}
              files={here.files}
              editing={editing === NEW || editing === NEW_DOC ? null : editing}
              placesFor={(t) =>
                placesOf(folders, t.kind === 'folder' ? underOf(folders, t.row.id) : new Set())
              }
              busy={act.busy}
              problem={act.problem}
              onEdit={edit}
              onRename={rename}
              onMove={move}
              onTrash={trashOne}
              onOpenFile={openFile}
            />
          )}
        </section>
      )}
    </div>
  );
}

/** 새 폴더 · 새 문서: 같은 이름을 다시 보내면 같은 requestId (응답을 놓쳐 다시 눌러도 하나), 이름을 바꾸면 새 requestId */
function NewName({
  busy,
  problem,
  onSubmit,
  onClose,
}: {
  busy: boolean;
  problem: string | null;
  onSubmit: (name: string, requestId: string) => Promise<boolean>;
  onClose: () => void;
}) {
  const sent = useRef<{ name: string; id: string } | null>(null);
  function submit(name: string) {
    if (sent.current?.name !== name) sent.current = { name, id: crypto.randomUUID() };
    return onSubmit(name, sent.current.id);
  }
  return (
    <DriveNameForm
      initial=""
      label="추가"
      busy={busy}
      problem={problem}
      onSubmit={submit}
      onClose={onClose}
    />
  );
}
