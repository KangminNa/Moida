import type { FileShareRow } from '../drive.tables';

// 파일 공유 링크의 읽기 모양 (관리자만). 웹이 `import type`으로 가져온다.
// path는 공개 주소(/share/f/<토큰>)다: 토큰은 저장하지 않고 읽을 때마다 서버 키로 다시 만든다 (platform ShareLink)

/** 공유 링크 한 줄과 그 파일의 이름 · 마지막 버전 */
export type FileShareLine = FileShareRow & { file_name: string; latest_revision: number };

/** 공유 링크 하나 */
export class FileShareView {
  constructor(
    private readonly row: Readonly<FileShareLine>,
    private readonly path: string,
    private readonly now: Date,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      fileId: r.file_id,
      fileName: r.file_name,
      /** 링크가 보여 주는 버전 (만든 때 고정) */
      revision: r.revision,
      /** 파일의 마지막 버전. revision보다 크면 링크에 없는 새 버전이 있다 */
      latestRevision: r.latest_revision,
      path: this.path,
      expiresAt: r.expires_at.toISOString(),
      endedAt: r.ended_at?.toISOString() ?? null,
      createdAt: r.created_at.toISOString(),
      /** 지금 열리는가 (끄지 않았고 기간 안) */
      live: r.ended_at === null && r.expires_at.getTime() > this.now.getTime(),
    };
  }
}

/** 살아 있는 공유 링크 목록 */
export class FileShareListView {
  constructor(private readonly shares: readonly FileShareView[]) {}

  toJSON() {
    return { shares: this.shares.map((s) => s.toJSON()) };
  }
}
