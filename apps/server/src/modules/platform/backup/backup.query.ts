import { Injectable } from '@nestjs/common';
import type { Actor } from '../base/actor';
import { BaseQuery } from '../base/base-query';
import { backups } from '../platform.schema';
import { BackupLastView } from './backup.view';

/** 전체 백업 기록 읽기 (관리자) */
@Injectable()
export class BackupQuery extends BaseQuery {
  async last(actor: Actor): Promise<BackupLastView> {
    actor.assertOwner();
    const [row] = await this.rows(backups, {}, { order: ['finished_at desc'], limit: 1 });
    return new BackupLastView(row ?? null, new Date());
  }
}
