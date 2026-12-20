// 작업 폴더 고르기의 모양 (L1, GET /api/hubs/:id/folders, 관리자만)

/** 폴더 한 줄: 권한의 세기와 그 폴더를 마지막으로 쓴 때(받은 권한만이면 null) */
export class ChatFolderView {
  constructor(
    private readonly path: string,
    private readonly granted: 'read' | 'write',
    private readonly recentAt: Date | null,
  ) {}

  toJSON() {
    const name = this.path.split('/').filter(Boolean).pop() ?? this.path;
    return {
      path: this.path,
      name,
      granted: this.granted,
      recentAt: this.recentAt?.toISOString() ?? null,
    };
  }
}

/** 최근 쓴 것 먼저, 그다음 받은 권한. anyWrite: 파일 손 전체에 쓰기 권한이 있어 아무 폴더나 고를 수 있다 */
export class ChatFolderListView {
  constructor(
    private readonly folders: readonly ChatFolderView[],
    private readonly anyWrite: boolean,
  ) {}

  toJSON() {
    return { folders: this.folders.map((f) => f.toJSON()), anyWrite: this.anyWrite };
  }
}
