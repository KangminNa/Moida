/** 고를 수 있는 폴더 하나 */
export interface WorkFolderChoice {
  readonly path: string;
  /** 저장소의 사본에서 할 수 있는가 */
  readonly copy: boolean;
  /** 사본을 만들 수 없는 까닭 (RepoLook.reason). 만들 수 있거나 모르면 null */
  readonly reason: string | null;
}

/** work_in_folder의 답: 고를 폴더들이거나(folder 없이 부름), 옮긴 폴더 */
export class WorkFolderView {
  private constructor(private readonly body: object) {}

  /** whole: 파일 권한이 컴퓨터 전체라 목록 밖의 폴더도 된다 */
  static choices(folders: readonly WorkFolderChoice[], whole: boolean): WorkFolderView {
    return new WorkFolderView({ moved: false, folders, whole });
  }

  /** branch: 사본의 브랜치. 폴더에서 바로 하면 null */
  static moved(folder: string, branch: string | null): WorkFolderView {
    return new WorkFolderView({ moved: true, folder, branch });
  }

  toJSON() {
    return this.body;
  }
}
