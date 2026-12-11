'use client';

import dynamic from 'next/dynamic';
import { useMe } from '../../_account/live';
import { useDriveDoc } from '../../_drive/live';
import type { DriveFile } from '../../_drive/types';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';

const CONFLICT = '그사이 새 버전이 생겼어요. 최신 버전을 다시 읽었어요';

/** 같이 쓰기 편집기: 문서를 열 때만 싣는다 (Tiptap · Yjs 묶음이 크다) */
const CollabEditor = dynamic(
  () => import('../../_workshop/editor/CollabEditor').then((m) => m.CollabEditor),
  { ssr: false, loading: () => <p className="label-mono loading">불러오는 중…</p> },
);

// 문서 하나 (파일 D2, 2026-12-11): 같이 쓰기 편집기(drive:<파일 id>)와 "버전 저장".
// 쓰는 중인 글은 서버가 2초마다 남기고, 버전 저장을 눌러야 새 버전(md)이 쌓인다. 새 버전이 앞서면 알리기만 한다
export function DriveDocPanel({
  id,
  reload,
  onClose,
}: {
  id: string;
  reload: () => unknown;
  onClose: () => void;
}) {
  const doc = useDriveDoc(id);
  const me = useMe();
  const save = useAction();

  async function write(body: string, note: string): Promise<number | null> {
    const file = doc.data?.file;
    if (!file) return null;
    const reply = await save.run(
      'save',
      () =>
        api<DriveFile>('POST', `/api/drive/files/${id}/doc-revisions`, {
          version: file.version,
          body,
          ...(note ? { note } : {}),
        }),
      {
        done: '버전 저장',
        reload: () => Promise.all([doc.reload(), reload()]),
        conflict: CONFLICT,
      },
    );
    return reply?.ok ? reply.data.revision : null;
  }

  if (doc.error) return <p className="error">{doc.error}</p>;
  if (!doc.data) return <p className="label-mono loading">불러오는 중…</p>;
  return (
    <CollabEditor
      doc={`drive:${id}`}
      latest={{ n: doc.data.revision, body: doc.data.body }}
      readOnly={false}
      who={me.data?.name ?? '관리자'}
      busy={save.busy !== null}
      problem={save.problem}
      onSave={write}
      onClose={onClose}
    />
  );
}
