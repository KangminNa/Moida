import { Injectable } from '@nestjs/common';
import {
  Actor,
  BaseService,
  Database,
  Idempotency,
  NotFound,
  RuleViolation,
  SensitivePolicy,
} from '../../platform';
import type { SaveRowInput } from './app-data.input';
import { AppRowSavedView } from './app-data.view';
import { AppFileRepository } from './app-file.repository';
import { AppTable } from './app-table';
import { AppTableRepository } from './app-table.repository';

// 에이전트가 공개하는 표에 임시 줄을 쓴다 (Moida 2 S5a, 블로그 → 앱: 예전 blog_save_draft). 승인 없이 바로 쓴다:
// 임시 줄은 방문자에게 보이지 않고, 공개는 app.row.publish 승인 뒤에만 (원칙 7). 공개한 줄은 고치지 않는다
// (고치면 방문자 화면에서 사라진다: 관리자가 내린 뒤). 글자 칸의 비밀값은 저장 전에 지운다 (SensitivePolicy).
// 새 줄은 만든 일을 app_row_tasks에 남긴다 (대화의 결과 카드가 그 대화의 일이 만든 줄을 찾는다)
@Injectable()
export class AppRowSaveService extends BaseService {
  private static readonly ACTION = 'app_row_save';

  constructor(
    db: Database,
    private readonly sensitive: SensitivePolicy,
  ) {
    super(db);
  }

  async save(actor: Actor, req: SaveRowInput): Promise<AppRowSavedView> {
    actor.assertCan(Actor.WRITE);
    const spaceId = actor.requireSpace();
    const taskId = actor.runTask();
    const scope = taskId ?? actor.id ?? spaceId;
    const now = new Date();
    return this.transaction(async (tx) => {
      const once = new Idempotency(tx, scope, req.requestId, AppRowSaveService.ACTION);
      const before = await once.previous();
      if (before)
        return new AppRowSavedView(
          String(before.table),
          String(before.rowId),
          before.created === true,
        );
      const tables = new AppTableRepository(tx);
      const table = await tables.openOf(req.appId, req.table);
      if (!table?.inSpace(spaceId)) throw new NotFound('없는 표예요');
      if (!table.publishes)
        throw new RuleViolation(
          `공개하는 표(publish)에만 써요: ${table.name}은 propose_setting app_data로`,
        );
      const values = this.scrubbed(
        await new AppFileRepository(tx).checked(table, req.values),
        table,
      );
      let rowId = req.rowId;
      if (rowId === null) {
        const [all] = await tables.countRows(table, null);
        if (all >= AppTable.ROWS_MAX) throw new RuleViolation('표가 가득 찼어요');
        rowId = String((await tables.insertRow(table, null, values, now)).id);
        if (taskId !== null) await tables.noteTask(spaceId, table, rowId, taskId);
      } else {
        const row = await tables.readRow(table, rowId);
        if (!row) throw new NotFound('없는 줄이에요');
        if (row[AppTable.STATUS] !== AppTable.DRAFT)
          throw new RuleViolation('공개한 줄은 고치지 않아요 (관리자가 내린 뒤 고쳐요)');
        await tables.updateRow(table, rowId, values, now);
      }
      const created = req.rowId === null;
      await once.remember({ table: table.name, rowId, created });
      return new AppRowSavedView(table.name, rowId, created);
    });
  }

  /** 글자 칸의 비밀값을 지운다 (사람이 쓴 것이 아니라 AI가 쓴 값) */
  private scrubbed(values: Record<string, unknown>, table: AppTable): Record<string, unknown> {
    const out: Record<string, unknown> = { ...values };
    for (const [column, value] of Object.entries(values))
      if (table.columns[column] === 'text' && typeof value === 'string')
        out[column] = this.sensitive.scrub(column, value)[0];
    return out;
  }
}
