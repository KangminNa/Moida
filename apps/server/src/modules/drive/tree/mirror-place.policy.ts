import type { FileSourceSourceKind } from '../drive.tables';
import { DrivePolicy } from './drive.policy';
import { ProjectFolders } from './project-folder.policy';

// 비춘 파일의 자리 · 이름 (F2, 2026-12-12): 원본의 종류 · 형식으로 프로젝트 폴더의 하위 폴더를 고르고,
// 작업 결과물은 제목에 형식의 확장자를 붙인다. 같은 이름이 있으면 "이름 (2).확장자" …
// biome-ignore lint/complexity/noStaticOnlyClass: 비추는 자리 · 이름 규칙 한 곳
export class MirrorPlace {
  private static readonly NAME_TRIES = 20;
  private static readonly EXTENSION: Readonly<Record<string, string>> = {
    'image/png': '.png',
    'image/jpeg': '.jpg',
    'image/webp': '.webp',
    'image/gif': '.gif',
    'image/svg+xml': '.svg',
    'video/mp4': '.mp4',
    'video/webm': '.webm',
    'application/pdf': '.pdf',
    'text/html': '.html',
    'text/markdown': '.md',
    'text/plain': '.txt',
  };

  /** 하위 폴더의 키 (ProjectFolders.KINDS) */
  static keyOf(source: FileSourceSourceKind, kind: string, mime: string): string {
    if (source === 'web_find') return 'docs';
    if (source === 'output') {
      if (kind === 'document' || kind === 'slides' || kind === 'sheet') return 'docs';
      if (kind === 'image') return 'design';
      if (kind === 'video') return 'video';
    } else {
      if (kind === 'post' || kind === 'draft') return 'docs';
      if (kind === 'penpot' || kind === 'card') return 'design';
      if (kind === 'video') return 'video';
    }
    if (mime.startsWith('image/')) return 'design';
    if (mime.startsWith('video/')) return 'video';
    if (mime === 'application/pdf' || mime.startsWith('text/')) return 'docs';
    return 'other';
  }

  /** 하위 폴더의 요청 id */
  static folderRequest(projectId: string, key: string): string {
    return ProjectFolders.requestOf(projectId, key);
  }

  /** 첫 이름: 결과물은 그 이름, 작업 결과물은 제목 + 확장자(문서는 제목만) */
  static nameOf(title: string, mime: string | null, doc: boolean): string {
    const clean = title.normalize('NFC').replace(/[/\\]/g, '-').trim() || '파일';
    const extension = doc || mime === null ? '' : (MirrorPlace.EXTENSION[mime] ?? '');
    const has = extension !== '' && clean.toLowerCase().endsWith(extension);
    const room = DrivePolicy.NAME_MAX - extension.length - 5;
    return has
      ? clean.slice(0, DrivePolicy.NAME_MAX)
      : `${clean.slice(0, room).trim()}${extension}`;
  }

  /** 이름 후보: 그대로, 겹치면 "이름 (2).확장자" … */
  static candidates(name: string): string[] {
    const dot = name.lastIndexOf('.');
    const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
    const more = Array.from(
      { length: MirrorPlace.NAME_TRIES - 1 },
      (_, i) =>
        `${stem.slice(0, DrivePolicy.NAME_MAX - extension.length - 5)} (${i + 2})${extension}`,
    );
    return [name, ...more];
  }
}
