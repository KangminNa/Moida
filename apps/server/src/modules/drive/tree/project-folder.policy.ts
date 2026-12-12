import { DrivePolicy } from './drive.policy';

// 프로젝트 폴더 (F1, 2026-12-12, docs/기획서.md 결정): 프로젝트마다 서버가 맨 위에 폴더 하나와 하위 폴더 다섯을 만든다.
// 결과물을 종류별로 비춰 둘 자리다 (F2). 요청 id로 한 번만 만든다: 관리자가 휴지통에 보낸 폴더는 다시 만들지 않는다 (원칙 3)
// biome-ignore lint/complexity/noStaticOnlyClass: 프로젝트 폴더의 이름 · 요청 id 규칙 한 곳
export class ProjectFolders {
  /** 하위 폴더: 키(요청 id에 쓴다) · 화면 이름 */
  static readonly KINDS = [
    { key: 'docs', name: '문서' },
    { key: 'design', name: '디자인' },
    { key: 'code', name: '코드' },
    { key: 'video', name: '영상' },
    { key: 'other', name: '기타' },
  ] as const;

  /** 이름이 겹칠 때 붙이는 말 */
  static readonly SUFFIX = ' · 프로젝트';

  /** 폴더의 요청 id. 하위 폴더면 키를 붙인다 */
  static requestOf(projectId: string, key?: string): string {
    return key === undefined ? `project:${projectId}` : `project:${projectId}:${key}`;
  }

  /**
   * 맨 위 폴더 이름의 후보: 프로젝트 이름(폴더에 못 쓰는 / \ 는 -로), 겹치면 " · 프로젝트", 그래도 겹치면 " · 프로젝트 2" …
   * 쓸 수 없는 이름(빈 이름 등)이면 "프로젝트"
   */
  static names(projectName: string): string[] {
    const clean = projectName.normalize('NFC').replace(/[/\\]/g, '-').trim();
    const base = ProjectFolders.usable(clean) ? clean : '프로젝트';
    const room = DrivePolicy.NAME_MAX - ProjectFolders.SUFFIX.length - 3;
    const short = base.slice(0, room).trim();
    return [
      base,
      `${short}${ProjectFolders.SUFFIX}`,
      ...[2, 3, 4, 5].map((n) => `${short}${ProjectFolders.SUFFIX} ${n}`),
    ];
  }

  private static usable(name: string): boolean {
    try {
      DrivePolicy.nameOf(name);
      return true;
    } catch {
      return false;
    }
  }
}
