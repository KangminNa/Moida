'use client';

import { api } from '../_lib/client-api';
import { useLiveValue } from '../_lib/use-live';
import type { DriveDoc, DriveFileDetail, DriveList, DriveTrash, DriveTree } from './types';

/** 파일 화면이 다시 읽는 신호: 폴더 · 파일이 바뀜 */
const DRIVE_TOPICS = ['drive.folder.changed', 'drive.file.changed'];

/** 폴더 하나의 안 (null = 맨 위). projectId를 주면 그 프로젝트의 폴더 (없으면 missing) */
export function useDriveList(folderId: string | null, projectId: string | null = null) {
  const q = projectId ? `projectId=${projectId}` : folderId ? `folderId=${folderId}` : '';
  return useLiveValue(
    `drive:${q}`,
    () => api<DriveList>('GET', q ? `/api/drive?${q}` : '/api/drive'),
    DRIVE_TOPICS,
  );
}

/** 보이는 폴더 모두 (나무) · 쓴 양 · 한도 */
export function useDriveTree() {
  return useLiveValue(
    'drive-tree',
    () => api<DriveTree>('GET', '/api/drive/folders'),
    DRIVE_TOPICS,
  );
}

/** 휴지통 */
export function useDriveTrash() {
  return useLiveValue(
    'drive-trash',
    () => api<DriveTrash>('GET', '/api/drive/trash'),
    DRIVE_TOPICS,
  );
}

/** 파일 하나와 모든 버전 */
export function useDriveFile(id: string) {
  return useLiveValue(
    `drive-file:${id}`,
    () => api<DriveFileDetail>('GET', `/api/drive/files/${id}`),
    DRIVE_TOPICS,
  );
}

/** 문서의 마지막 버전 (D2): 본문(md) · 번호 */
export function useDriveDoc(id: string) {
  return useLiveValue(
    `drive-doc:${id}`,
    () => api<DriveDoc>('GET', `/api/drive/files/${id}/doc`),
    DRIVE_TOPICS,
  );
}
