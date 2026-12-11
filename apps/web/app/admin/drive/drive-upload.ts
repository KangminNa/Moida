'use client';

import type { DriveFile } from '../../_drive/types';
import { type ApiReply, uploadFile } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { bytes } from '../../_task/labels';

/** 파일은 본문 그대로 보낸다 (형식은 서버가 앞부분 · 이름으로 정한다) */
const OCTET = 'application/octet-stream';
const CONFLICT = '이미 바뀐 파일이에요. 최신 내용을 다시 읽었어요';

/** 이름이 같은가: 서버처럼 NFC로 맞추고 대소문자를 가리지 않는다 */
const sameName = (a: string, b: string) =>
  a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();

/** 보내기 전에 막은 것 (서버로 보내지 않는다) */
function refused(message: string): ApiReply<DriveFile> {
  return { ok: false, status: 0, error: { code: 'too_big', message } };
}

// 파일 올리기 (D1): 파일마다 새 requestId로 올린다. 같은 폴더에 같은 이름이 있으면(409 name_taken)
// 그 파일의 새 버전으로 올릴지 묻는다. 한도(파일 하나)는 보내기 전에 막는다
export function useDriveUpload(fileMax: number | null, reload: () => unknown) {
  const action = useAction();

  function tooBig(file: File): string | null {
    return fileMax !== null && file.size > fileMax
      ? `${bytes(fileMax)}보다 큰 파일이에요: ${file.name}`
      : null;
  }

  /** 있는 파일의 새 버전 (앞 버전은 그대로 남는다) */
  function revise(target: DriveFile, file: File) {
    const big = tooBig(file);
    return action.run(
      `rev:${target.id}`,
      () =>
        big
          ? Promise.resolve(refused(big))
          : uploadFile<DriveFile>(
              `/api/drive/files/${target.id}/revisions?version=${target.version}`,
              file,
              OCTET,
            ),
      { done: (f) => `${f.name} 버전 ${f.revision}`, reload, conflict: CONFLICT },
    );
  }

  /** 폴더(null = 맨 위)에 여러 파일. here는 그 폴더에 지금 보이는 파일 (같은 이름을 찾는다) */
  async function upload(
    files: readonly File[],
    folderId: string | null,
    here: readonly DriveFile[],
  ) {
    for (const file of files) {
      const big = tooBig(file);
      const q = new URLSearchParams({ requestId: crypto.randomUUID(), name: file.name });
      if (folderId) q.set('folderId', folderId);
      const reply = await action.run(
        `up:${file.name}`,
        () =>
          big
            ? Promise.resolve(refused(big))
            : uploadFile<DriveFile>(`/api/drive/files?${q}`, file, OCTET),
        { done: (f) => `${f.name} 올림`, reload },
      );
      if (reply?.ok !== false || reply.error.reason !== 'name_taken') continue;
      const same = here.find((f) => sameName(f.name, file.name));
      if (
        same &&
        window.confirm(`${same.name}이 이미 있어요. 새 버전으로 올릴까요? 앞 버전은 남아요`)
      )
        await revise(same, file);
    }
  }

  return { upload, revise, busy: action.busy, problem: action.problem, clear: action.clear };
}
