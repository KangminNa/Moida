import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, HubFolders, type Sql } from '../../platform';
import { PartCopies } from './part-copies';
import { PartCopyRepository } from './part-copy.repository';
import type { SubtaskOrder } from './subtask-order.input';
import { Task } from './task';
import { TaskKinds } from './task-kinds';

// 나눈 일의 사본을 둘 자리 (O4a 2026-12-23, docs/허브.md 5s). 나누기 전에 트랜잭션 밖에서 본다
@Injectable()
export class PartCopyQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly folders: HubFolders,
  ) {
    super(db);
  }

  /** 컴퓨터에서 도는 나눈 일의 수만큼 사본을 더 둘 수 있는가. 넘으면 RuleViolation workspace_limit */
  async assertRoom(actor: Actor, taskId: string, orders: readonly SubtaskOrder[]): Promise<void> {
    const base = await new PartCopyRepository(this.sql).baseOf(taskId);
    if (base === null || !(await this.folders.canSplit(base.hubId))) return;
    const here = orders.filter(
      (o) => TaskKinds.runsOnOf(String(o.fields.kind ?? Task.GENERAL), base.hubId) !== null,
    );
    if (here.length > 0) await this.folders.assertCopyRoom(actor, base.hubId, here.length);
  }

  /** 트랜잭션 하나에서 쓰는 사본 주기 · 모으기 */
  copies(tx: Sql): PartCopies {
    return new PartCopies(tx, this.folders);
  }
}
