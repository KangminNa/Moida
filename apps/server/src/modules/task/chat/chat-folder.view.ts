// 작업 폴더 고르기의 모양 (L1, GET /api/hubs/:id/folders, 관리자만)

/** 폴더 한 줄: 권한의 세기와 그 폴더를 마지막으로 쓴 때(받은 권한만이면 null) */
export class ChatFolderView {
  constructor(
    readonly path: string,
    readonly granted: 'read' | 'write',
    private readonly recentAt: Date | null,
    /** 물은 저장소의 폴더인가 (O5c). 묻지 않았으면 null */
    readonly same: boolean | null = null,
  ) {}

  withSame(same: boolean): ChatFolderView {
    return new ChatFolderView(this.path, this.granted, this.recentAt, same);
  }

  toJSON() {
    const name = this.path.split('/').filter(Boolean).pop() ?? this.path;
    return {
      path: this.path,
      name,
      granted: this.granted,
      recentAt: this.recentAt?.toISOString() ?? null,
      same: this.same,
    };
  }
}

/** 물은 저장소의 폴더가 먼저, 그다음 최근 쓴 것, 그다음 받은 권한. anyWrite: 파일 손 전체에 쓰기 권한이 있어 아무 폴더나 고를 수 있다 */
export class ChatFolderListView {
  constructor(
    private readonly folders: readonly ChatFolderView[],
    private readonly anyWrite: boolean,
  ) {}

  toJSON() {
    const first = this.folders.filter((f) => f.same === true);
    const rest = this.folders.filter((f) => f.same !== true);
    return { folders: [...first, ...rest].map((f) => f.toJSON()), anyWrite: this.anyWrite };
  }
}
