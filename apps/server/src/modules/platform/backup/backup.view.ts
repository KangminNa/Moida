import type { BackupRow } from '../platform.tables';

/** 마지막 전체 백업 (콘솔 설정 › 사이트). 한 번도 없으면 last가 null */
export class BackupLastView {
  private static readonly STALE_MS = 7 * 86_400_000;

  constructor(
    private readonly row: Readonly<BackupRow> | null,
    private readonly now: Date,
  ) {}

  toJSON() {
    const at = this.row?.finished_at ?? null;
    return {
      last: this.row && at ? { finishedAt: at.toISOString(), bytes: Number(this.row.bytes) } : null,
      /** 7일 넘게 백업하지 않았거나 한 번도 없다 */
      stale: at === null || this.now.getTime() - at.getTime() > BackupLastView.STALE_MS,
    };
  }
}
