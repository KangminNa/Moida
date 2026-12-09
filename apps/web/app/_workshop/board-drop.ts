import { FILE_ACCEPT, fileMaxMb } from './labels';
import type { Item, Room } from './types';

// 결과물 보드에 놓거나 붙여 넣은 파일 (F안): 형식 · 크기를 올리기 전에 본다 (서버 ItemFiles가 다시 본다).
// 프레임 위에 놓으면 그 결과물의 새 버전, 빈 곳이면 새 결과물

/** 끌어 놓기 · 붙여넣기에서 파일만 */
export function filesOf(data: DataTransfer | null): File[] {
  return data ? [...data.files] : [];
}

/** 끌고 있는 것에 파일이 있는가 (놓기 전에는 파일 이름을 모른다) */
export function carriesFiles(data: DataTransfer | null): boolean {
  return !!data && [...data.types].includes('Files');
}

/** 이 작업에 올리지 못하는 까닭 (올릴 수 있으면 null) */
export function fileProblem(file: File, kind: Room['kind']): string | null {
  const max = fileMaxMb(kind);
  if (file.size > max * 1024 * 1024) return `파일 하나는 ${max}MB까지예요`;
  const dot = file.name.lastIndexOf('.');
  const ext = dot < 0 ? '' : file.name.slice(dot).toLowerCase();
  return FILE_ACCEPT[kind].split(',').includes(ext)
    ? null
    : `올리지 못하는 형식이에요 (${ext || '확장자 없음'})`;
}

/** 파일을 새 버전으로 받는 결과물 (글 · Penpot · 카드뉴스는 자기 길로 새 버전을 만든다) */
export function takesFileVersion(item: Item): boolean {
  return item.kind === 'file' || item.kind === 'draft';
}

/** 붙여 넣은 그림의 이름: 브라우저가 주는 image.png 대신 붙인 때 */
export function pastedName(file: File): File {
  if (file.name && file.name !== 'image.png') return file;
  const at = new Date().toLocaleString('ko-KR', { hour12: false }).replace(/[^0-9]+/g, '-');
  return new File([file], `붙여넣은 그림 ${at.replace(/-$/, '')}.png`, { type: file.type });
}
