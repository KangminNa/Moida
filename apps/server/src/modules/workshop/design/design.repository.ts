import { TableRepository } from '../../platform';
import { designFiles, designRuns } from '../workshop.schema';
import type { DesignFileRow, DesignRunRow } from '../workshop.tables';
import { DesignFile } from './design-file';
import { DesignRun } from './design-run';

// workshop.design_files ↔ DesignFile
export class DesignFileRepository extends TableRepository<DesignFileRow, DesignFile> {
  protected readonly table = designFiles;
  protected readonly noun = 'AI 제안 파일';

  protected toEntity(row: DesignFileRow): DesignFile {
    return DesignFile.restore(row);
  }

  /** 결과물의 적용하지 않은 사본 (잠금). 없으면 null */
  ofItem(itemId: string, lock = false): Promise<DesignFile | null> {
    return this.findOne({ item_id: itemId, applied_at: null }, { lock });
  }
}

// workshop.design_runs ↔ DesignRun (추가만)
export class DesignRunRepository extends TableRepository<DesignRunRow, DesignRun> {
  protected readonly table = designRuns;
  protected readonly noun = 'AI 디자인 실행';

  protected toEntity(row: DesignRunRow): DesignRun {
    return DesignRun.restore(row);
  }
}
