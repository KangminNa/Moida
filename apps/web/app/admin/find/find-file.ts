'use client';

import { useRouter } from 'next/navigation';
import { useRef } from 'react';
import type { DriveFile, DriveTree } from '../../_drive/types';
import { type ApiReply, api, uploadFile } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { chatDraftHref } from '../../_task/chat-draft';
import type { ReadShot, WebFind } from '../../_task/types';

/** 프로젝트 폴더 안 문서 폴더의 이름 (서버 ProjectFolders.KINDS의 docs) */
const DOCS_FOLDER = '문서';
/** 서버가 프로젝트 폴더를 갖추기를 기다리는 횟수 (1초마다) */
const FOLDER_TRIES = 10;

/** 폴더에 쓸 수 있는 그림 이름 */
function shotName(title: string, mime: string): string {
  const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png';
  const clean = title.replace(/[/\\]/g, '-').trim().slice(0, 80) || '카드';
  return `찾기 그림 · ${clean}.${ext}`;
}

/** 프로젝트의 문서 폴더. 프로젝트를 막 만들었으면 서버가 폴더를 갖출 때까지 잠깐 기다린다 */
async function docsFolderOf(projectId: string): Promise<string | null> {
  for (let i = 0; i < FOLDER_TRIES; i++) {
    const tree = await api<DriveTree>('GET', '/api/drive/folders');
    if (tree.ok) {
      const top = tree.data.folders.find(
        (f) => f.projectId === projectId && f.parentId === null && !f.deletedAt,
      );
      const docs = tree.data.folders.find(
        (f) => top && f.parentId === top.id && f.name === DOCS_FOLDER && !f.deletedAt,
      );
      if (docs) return docs.id;
    }
    await new Promise((done) => setTimeout(done, 1000));
  }
  return null;
}

/** 카드 그림(서버 브라우저가 찍은 것)을 문서 폴더에 올린다. 못 올린 장 수를 돌려준다 */
async function keepShots(find: WebFind, projectId: string): Promise<number> {
  const cards = [
    ...find.earlier.flatMap((t) => t.result?.cards ?? []),
    ...(find.result?.cards ?? []),
  ];
  const shots = cards.filter((c) => c.readId);
  if (shots.length === 0) return 0;
  const folderId = await docsFolderOf(projectId);
  if (!folderId) return shots.length;
  let missed = 0;
  for (const card of shots) {
    const shot = await api<ReadShot | null>('GET', `/api/p/browser-tabs/reads/${card.readId}/shot`);
    if (!shot.ok || !shot.data) {
      missed++;
      continue;
    }
    const bytes = Uint8Array.from(atob(shot.data.image), (c) => c.charCodeAt(0));
    const file = new File([bytes], shotName(card.title, shot.data.mime), { type: shot.data.mime });
    // 같은 그림은 한 번만 (읽기 id로 요청 id를 정한다). 이미 있는 이름(409)도 올린 것으로 본다
    const q = new URLSearchParams({
      requestId: `find-shot:${card.readId}`,
      folderId,
      name: file.name,
    });
    const up: ApiReply<DriveFile> = await uploadFile<DriveFile>(
      `/api/drive/files?${q}`,
      file,
      'application/octet-stream',
    );
    if (!up.ok && up.status !== 409) missed++;
  }
  return missed;
}

/** 프로젝트의 Moda 대화로 넘길 첫 말 */
function askText(find: WebFind, missed: number): string {
  const want = find.result?.offerProject ?? '이 찾기로 결과물을';
  return [
    `"${find.q}" 찾기를 프로젝트로 정리했어요. 문서 폴더의 "찾기 · ${find.q}"(카드 · 출처)를 바탕으로 만들어 줘.`,
    `바라는 것: ${want}`,
    missed > 0 ? `(카드 그림 ${missed}장은 못 올렸어요)` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

// 찾기를 프로젝트로 정리 (2026-12-12): 서버가 흐름 전체를 프로젝트(새것이나 고른 것)에 묶고 찾기 문서를 문서 폴더에 비춘다.
// 화면은 카드 그림을 같은 폴더에 올리고, 결과물 요청을 채운 그 프로젝트의 새 대화를 연다 (보내기는 관리자가 누른다)
export function useFindFile() {
  const action = useAction();
  const router = useRouter();
  const requestId = useRef('');
  if (!requestId.current) requestId.current = crypto.randomUUID();

  async function file(find: WebFind, projectId: string | null, name: string | null) {
    const reply = await action.run('file', () =>
      api<WebFind>('POST', `/api/web-finds/${find.id}/project`, {
        requestId: requestId.current,
        projectId,
        name,
      }),
    );
    if (!reply?.ok || !reply.data.projectId) return;
    requestId.current = crypto.randomUUID();
    const missed = await keepShots(reply.data, reply.data.projectId);
    const href = chatDraftHref(askText(reply.data, missed));
    router.push(`${href}&project=${reply.data.projectId}`);
  }

  return { file, busy: action.busy !== null, problem: action.problem };
}
