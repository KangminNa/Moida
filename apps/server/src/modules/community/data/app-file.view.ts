import type { AppFileRow } from '../community.tables';

/** 올린 그림 하나: 표의 file 칸에 그대로 넣는 값 { hash, mime, size } */
export class AppFileView {
  constructor(private readonly row: Pick<AppFileRow, 'blob_hash' | 'mime' | 'size'>) {}

  toJSON() {
    return { hash: this.row.blob_hash, mime: this.row.mime, size: this.row.size };
  }
}
