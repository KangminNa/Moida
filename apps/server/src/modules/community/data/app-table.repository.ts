import { BaseEntity, type Row, TableRepository } from '../../platform';
import { appTableMarks, appTables } from '../community.schema';
import type { AppTableMarkRow, AppTableRow } from '../community.tables';
import { type AppDataFilter, AppTable } from './app-table';
import { AppTableMark } from './app-table-mark';

// community.app_tables ↔ AppTable, 그리고 앱마다의 스키마(app_<앱 id>)에 있는 실제 표의 SQL (스토어 12.4).
// load · lock의 첫 값은 앱 id다. 이름은 모두 선언 목록(AppTable)에서 온 것만 SQL에 쓴다: 요청의 글자는 값(매개변수)으로만 간다.
// 줄에는 엔티티가 없다 (칸을 앱이 정한다): 값은 AppTable.checked가 타입에 맞춘 것만 받는다.
// 회원 쪽 쿼리는 asMember 뒤에 한다: 그 트랜잭션은 역할 moida_app으로 돌아 행 수준 보안(ensure가 건 정책)이 걸린다.
export class AppTableRepository extends TableRepository<AppTableRow, AppTable> {
  protected readonly table = appTables;
  protected readonly noun = '표';
  private static readonly ROLE = 'moida_app';
  /** 지금 회원 (없으면 NULL): asMember가 정한 값 */
  private static readonly ME = `nullif(current_setting('moida.member', true), '')`;

  protected toEntity(row: AppTableRow): AppTable {
    return AppTable.restore(row);
  }

  protected override select(appId: string, id: string, lock: boolean): Promise<readonly Row[]> {
    return this.rows(appTables, { id, app_id: appId }, { lock });
  }

  /** 앱의 표 전부 (닫힌 것까지). lock이면 맞추는 동안 잠근다 */
  listOf(appId: string, lock = false): Promise<AppTable[]> {
    return this.find({ app_id: appId }, { order: ['name'], lock });
  }

  /** 이 앱의 표를 맞추는 동안 다른 맞추기를 기다리게 한다 (표가 아직 없는 앱도 잠근다) */
  async lockApp(appId: string): Promise<void> {
    await this.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`app-tables:${appId}`}, 0))`;
  }

  /** 앱의 열려 있는 표 하나. 없거나 닫혔으면 null */
  async openOf(appId: string, name: string): Promise<AppTable | null> {
    return this.findOne({ app_id: appId, name, open: true });
  }

  /**
   * 실제 표를 선언에 맞춘다: 없는 스키마 · 표 · 칸을 더하고 정책을 다시 건다. 지우는 DDL은 없다.
   * 이름은 AppTable이 거른 것(영문 소문자 · 숫자 · _)이고 타입은 정해진 목록의 글자다
   */
  async ensure(table: AppTable): Promise<void> {
    const schema = AppTable.schemaOf(table.appId);
    const at = `"${schema}"."${table.name}"`;
    const role = AppTableRepository.ROLE;
    const run = (text: string) => this.sql.unsafe(text);
    await run(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
    await run(`GRANT USAGE ON SCHEMA "${schema}" TO ${role}`);
    await run(`CREATE TABLE IF NOT EXISTS ${at} (
      id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
      owner uuid,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now())`);
    for (const [column, type] of Object.entries(table.columns))
      await run(
        `ALTER TABLE ${at} ADD COLUMN IF NOT EXISTS "${column}" ${AppTable.SQL_TYPES[type]}`,
      );
    // 공개하는 표 (2026-12-01): 새 줄은 임시. 회원 쪽은 공개한 줄만 읽고, 쓰기는 임시까지다
    if (table.publishes) {
      await run(`ALTER TABLE ${at} ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'draft'
        CHECK (status IN ('draft', 'published'))`);
      await run(`ALTER TABLE ${at} ADD COLUMN IF NOT EXISTS published_at timestamptz`);
      // 줄의 버전: 공개 승인의 대상 버전 (트리거만 정한다, 마이그레이션 app_row_revision)
      await run(`ALTER TABLE ${at} ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1`);
      await run(`CREATE OR REPLACE TRIGGER moida_revision BEFORE INSERT OR UPDATE ON ${at}
        FOR EACH ROW EXECUTE FUNCTION community.app_row_revision()`);
      await run(
        `CREATE INDEX IF NOT EXISTS "${table.name}_published" ON ${at} (published_at DESC) WHERE status = 'published'`,
      );
    }
    await this.ensureHistory(table, at);
    const shown = table.publishes ? ` AND status = 'published'` : '';
    const drafted = table.publishes ? ` AND status = 'draft'` : '';
    await run(`CREATE INDEX IF NOT EXISTS "${table.name}_owner" ON ${at} (owner, id DESC)`);
    await run(`ALTER TABLE ${at} ENABLE ROW LEVEL SECURITY`);
    await run(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${at} TO ${role}`);
    const me = AppTableRepository.ME;
    const mine = `owner::text = ${me}`;
    const reads = { anyone: 'true', member: `${me} IS NOT NULL`, owner: mine, admin: 'false' };
    const inserts =
      table.writeRule === 'admin' ? 'false' : `${me} IS NOT NULL AND ${mine}${drafted}`;
    const edits = table.writeRule === 'owner' ? mine : 'false';
    for (const name of ['moida_read', 'moida_insert', 'moida_update', 'moida_delete'])
      await run(`DROP POLICY IF EXISTS ${name} ON ${at}`);
    await run(
      `CREATE POLICY moida_read ON ${at} FOR SELECT TO ${role} USING ((${reads[table.readRule]})${shown})`,
    );
    await run(`CREATE POLICY moida_insert ON ${at} FOR INSERT TO ${role} WITH CHECK (${inserts})`);
    await run(
      `CREATE POLICY moida_update ON ${at} FOR UPDATE TO ${role} USING (${edits}) WITH CHECK (${edits})`,
    );
    await run(`CREATE POLICY moida_delete ON ${at} FOR DELETE TO ${role} USING (${edits})`);
  }

  /**
   * 기록 표 (history, Moida 2 S5a): 고치기 · 지우기 전 모습을 <표>__history에 추가만 한다 (트리거는 migration의 community.app_row_history,
   * 회원 쪽 역할은 기록 표에 권한이 없다). 선언에서 끄면 트리거만 거두고 기록은 남는다 (원칙 2)
   */
  private async ensureHistory(table: AppTable, at: string): Promise<void> {
    const run = (text: string) => this.sql.unsafe(text);
    if (!table.keepsHistory) {
      await run(`DROP TRIGGER IF EXISTS moida_history ON ${at}`);
      return;
    }
    const kept = `"${AppTable.schemaOf(table.appId)}"."${table.historyName}"`;
    await run(`CREATE TABLE IF NOT EXISTS ${kept} (
      id uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
      row_id uuid NOT NULL,
      change text NOT NULL CHECK (change IN ('update', 'delete')),
      data jsonb NOT NULL,
      at timestamptz NOT NULL DEFAULT now())`);
    await run(`CREATE INDEX IF NOT EXISTS "${table.historyName}_row" ON ${kept} (row_id, at DESC)`);
    await run(`CREATE OR REPLACE TRIGGER moida_append_only BEFORE UPDATE OR DELETE ON ${kept}
      FOR EACH ROW EXECUTE FUNCTION platform.forbid_update_delete()`);
    await run(`CREATE OR REPLACE TRIGGER moida_history BEFORE UPDATE OR DELETE ON ${at}
      FOR EACH ROW EXECUTE FUNCTION community.app_row_history()`);
  }

  /** 줄 하나의 기록 (최근 것부터, 서버 역할). 기록하지 않는 표면 빈 목록 */
  async historyOf(table: AppTable, id: string, limit: number): Promise<readonly Row[]> {
    if (!table.keepsHistory) return [];
    return this.sql`
      SELECT change, data, at FROM ${this.sql(AppTable.schemaOf(table.appId))}.${this.sql(table.historyName)}
      WHERE row_id = ${id} ORDER BY at DESC, id DESC LIMIT ${limit}`;
  }

  /** RSS: 공개한 줄을 처음 공개한 때의 최근 것부터 (서버 역할, 부르는 쪽이 앱이 보이는지 본다) */
  feedRows(table: AppTable, limit: number): Promise<readonly Row[]> {
    const feed = table.feed;
    if (!feed) return Promise.resolve([]);
    const sql = this.sql;
    const summary = feed.summary ? sql`${sql(feed.summary)}` : sql`NULL::text`;
    return sql`
      SELECT id, ${sql(feed.title)} AS title, ${summary} AS summary, published_at, updated_at
      FROM ${this.at(table)} WHERE status = 'published'
      ORDER BY published_at DESC NULLS LAST, id DESC LIMIT ${limit}`;
  }

  /**
   * 이 트랜잭션의 남은 쿼리를 회원 쪽 역할로 돌린다 (행 수준 보안이 걸린다). memberId가 null이면 로그인하지 않은 방문자.
   * 이 뒤에는 community의 다른 표를 읽지 못하므로 회원 행 확인은 이 앞에서 한다. 쿼리는 5초까지
   */
  async asMember(memberId: string | null): Promise<void> {
    await this.sql`SELECT set_config('moida.member', ${memberId ?? ''}, true)`;
    await this.sql.unsafe(`SET LOCAL statement_timeout = 5000`);
    await this.sql.unsafe(`SET LOCAL ROLE ${AppTableRepository.ROLE}`);
  }

  /** asMember 뒤에 서버의 역할로 돌아간다 (같은 트랜잭션에서 outbox에 남길 때) */
  async asServer(): Promise<void> {
    await this.sql.unsafe('RESET ROLE');
  }

  /**
   * 앱 함수가 앱 자신으로 쓸 때 (스케줄 · 이벤트 · 웹훅 · 관리자의 호출, docs/앱함수.md 4장): 역할을 바꾸지 않고(관리자의 넣기 · 지우기와 같다)
   * 쿼리만 5초로 막는다. 이름은 여전히 선언 목록에서만 온다
   */
  async asApp(): Promise<void> {
    await this.sql.unsafe(`SET LOCAL statement_timeout = 5000`);
  }

  /**
   * 이 앱의 보이는 버전에 이 표 · 바뀜("<표>.insert")을 듣는 함수가 있는가 (같은 모듈의 함수 묶음 표를 읽기만 한다):
   * 듣는 함수가 있을 때만 community.app_data.changed를 남겨 이벤트가 쓸데없이 쌓이지 않게
   */
  async listened(appId: string, event: string): Promise<boolean> {
    const [row] = await this.sql<{ yes: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM community.app_functions f, jsonb_each(f.functions) e
        WHERE f.app_id = ${appId} AND e.value -> 'on' ? ${event}
      ) AS yes`;
    return row?.yes === true;
  }

  /** 줄 읽기: 조건(AND) · 정렬 · 개수. 한 개 더 읽어 뒤가 있는지 알린다 (부르는 쪽이 자른다) */
  readRows(
    table: AppTable,
    filters: readonly AppDataFilter[],
    order: readonly [string, boolean],
    limit: number,
    offset: number,
  ): Promise<readonly Row[]> {
    const sql = this.sql;
    const where = filters.reduce(
      (all, f) =>
        sql`${all} AND ${sql(f.column)} ${sql.unsafe(AppTable.OPS[f.op] ?? '=')} ${f.value as string}`,
      sql`true`,
    );
    const [column, ascending] = order;
    return sql`
      SELECT ${sql(table.columnNames as string[])}
      FROM ${this.at(table)} WHERE ${where}
      ORDER BY ${sql(column)} ${ascending ? sql`ASC` : sql`DESC`} NULLS LAST, id DESC
      LIMIT ${limit + 1} OFFSET ${offset}`;
  }

  /** 줄 하나 (정책이 보여 주는 줄만). 없으면 null */
  async readRow(table: AppTable, id: string): Promise<Row | null> {
    const [row] = await this.sql`
      SELECT ${this.sql(table.columnNames as string[])} FROM ${this.at(table)} WHERE id = ${id}`;
    return row ?? null;
  }

  /** 줄 수: 표 전체(한도까지만 센다) · 그 회원의 것 */
  async countRows(table: AppTable, ownerId: string | null): Promise<readonly [number, number]> {
    const cap = AppTable.ROWS_MAX + 1;
    const [all] = await this.sql<{ n: string }[]>`
      SELECT count(*) AS n FROM (SELECT 1 FROM ${this.at(table)} LIMIT ${cap}) t`;
    if (ownerId === null) return [Number(all?.n ?? 0), 0];
    const [own] = await this.sql<{ n: string }[]>`
      SELECT count(*) AS n FROM ${this.at(table)} WHERE owner = ${ownerId}`;
    return [Number(all?.n ?? 0), Number(own?.n ?? 0)];
  }

  /** 줄 하나 넣기. id는 서버가 만든다 (역할 moida_app은 기본값 함수를 부르지 못한다). 넣은 줄을 돌려준다 */
  async insertRow(
    table: AppTable,
    ownerId: string | null,
    values: Readonly<Record<string, unknown>>,
    now: Date,
  ): Promise<Row> {
    const row = {
      ...values,
      id: BaseEntity.newId(),
      owner: ownerId,
      created_at: now,
      updated_at: now,
      // 공개하는 표의 새 줄은 늘 임시 (공개는 setStatus만)
      ...(table.publishes ? { [AppTable.STATUS]: AppTable.DRAFT } : {}),
    };
    await this
      .sql`INSERT INTO ${this.at(table)} ${this.sql(row as unknown as Record<string, string>)}`;
    return Object.fromEntries(table.columnNames.map((c) => [c, (row as Row)[c] ?? null])) as Row;
  }

  /** 줄 하나 고치기. 바뀐 줄 수 (정책이 막았거나 없으면 0) */
  async updateRow(
    table: AppTable,
    id: string,
    values: Readonly<Record<string, unknown>>,
    now: Date,
  ): Promise<number> {
    const set = { ...values, updated_at: now };
    const done = await this.sql`
      UPDATE ${this.at(table)} SET ${this.sql(set as unknown as Record<string, string>)} WHERE id = ${id}`;
    return done.count;
  }

  /** 공개하는 표의 줄 하나의 공개 범위 (관리자 · 승인만, 서버 역할). 바뀐 줄 수 */
  async setStatus(table: AppTable, id: string, status: string, now: Date): Promise<number> {
    const first =
      status === AppTable.PUBLISHED
        ? this.sql`coalesce(published_at, ${now})`
        : this.sql`published_at`;
    const done = await this.sql`
      UPDATE ${this.at(table)} SET status = ${status}, published_at = ${first}, updated_at = ${now}
      WHERE id = ${id}`;
    return done.count;
  }

  /** 줄 하나의 처음 공개한 때 (없으면 null, 줄이 없어도 null) */
  async publishedAt(table: AppTable, id: string): Promise<Date | null> {
    const [row] = await this.sql<{ published_at: Date | null }[]>`
      SELECT published_at FROM ${this.at(table)} WHERE id = ${id}`;
    return row?.published_at ?? null;
  }

  /** 이 줄들 가운데 공개한 줄의 id (서버 역할) */
  async publishedIds(table: AppTable, ids: readonly string[]): Promise<string[]> {
    const rows = await this.sql<{ id: string }[]>`
      SELECT id FROM ${this.at(table)}
      WHERE id = ANY(${ids as string[]}::uuid[]) AND status = 'published'`;
    return rows.map((r) => r.id);
  }

  /** 이 작업들이 만든 아직 공개하지 않은 줄: 줄 id → 제목 (제목 칸이 없으면 표 이름) · 줄의 버전 */
  async draftsByTasks(
    taskIds: readonly string[],
  ): Promise<ReadonlyMap<string, { label: string; revision: number }>> {
    const made = await this.sql<{ row_id: string; app_id: string; table_name: string }[]>`
      SELECT row_id, app_id, table_name FROM community.app_row_tasks
      WHERE task_id = ANY(${taskIds as string[]}::uuid[]) ORDER BY created_at DESC LIMIT 20`;
    const out = new Map<string, { label: string; revision: number }>();
    for (const m of made) {
      const table = await this.openOf(m.app_id, m.table_name);
      if (!table?.publishes) continue;
      const row = await this.readRow(table, m.row_id);
      if (!row || row[AppTable.STATUS] !== AppTable.DRAFT) continue;
      const title = table.titleColumn ? String(row[table.titleColumn] ?? '') : '';
      out.set(m.row_id, {
        label: `${title || '제목 없음'} (표 ${table.name})`,
        revision: Number(row[AppTable.REVISION] ?? 1),
      });
    }
    return out;
  }

  /** 줄의 버전 (공개하는 표만, 서버 역할). 줄이 없으면 null */
  async revisionOf(table: AppTable, id: string): Promise<number | null> {
    const [row] = await this.sql<{ revision: number }[]>`
      SELECT revision FROM ${this.at(table)} WHERE id = ${id}`;
    return row ? Number(row.revision) : null;
  }

  /** 회원이 고친 공개하는 표의 줄을 다시 임시로 (회원 쪽 정책은 공개한 줄만 보여 서버 역할로 내리고 회원으로 돌아간다) */
  async redraft(table: AppTable, id: string, memberId: string, now: Date): Promise<void> {
    await this.asServer();
    await this.setStatus(table, id, AppTable.DRAFT, now);
    await this.asMember(memberId);
  }

  /** 공간의 열린 공개하는 표 (승인한 공개가 줄 id로 표를 찾는다) */
  publishingOf(spaceId: string): Promise<AppTable[]> {
    return this.find({ space_id: spaceId, open: true, publish: true }, { order: ['name'] });
  }

  /** 에이전트가 만든 줄과 그 일 (app_row_tasks, 대화의 결과 카드가 찾는다) */
  async noteTask(spaceId: string, table: AppTable, rowId: string, taskId: string): Promise<void> {
    await this.sql`
      INSERT INTO community.app_row_tasks (row_id, space_id, app_id, table_name, task_id)
      VALUES (${rowId}, ${spaceId}, ${table.appId}, ${table.name}, ${taskId})
      ON CONFLICT (row_id) DO NOTHING`;
  }

  /** 줄 하나 지우기. 지운 줄 수 */
  async deleteRow(table: AppTable, id: string): Promise<number> {
    const done = await this.sql`DELETE FROM ${this.at(table)} WHERE id = ${id}`;
    return done.count;
  }

  /** 앱의 표를 모두 지운다: 앱 스키마(표 · 줄째)와 표 목록 · 받은 그림의 줄. 지운 앱에만 (AppDataService.dropApp) */
  async dropApp(appId: string): Promise<void> {
    await this.sql.unsafe(`DROP SCHEMA IF EXISTS "${AppTable.schemaOf(appId)}" CASCADE`);
    await this.deleteRows(appTables, { app_id: appId });
    await this.deleteRows(appTableMarks, { app_id: appId });
    await this.sql`DELETE FROM community.app_row_tasks WHERE app_id = ${appId}`;
    // 앱이 받은 그림의 줄 (파일은 아무도 쓰지 않으면 platform이 지운다)
    await this.sql`DELETE FROM community.app_files WHERE app_id = ${appId}`;
  }

  /** 내보내기 (스토어 12.5): 표의 줄을 INSERT 문으로 (값은 Postgres가 적는다). 붙인 칸까지 싣는다 */
  async dumpRows(table: AppTable): Promise<readonly string[]> {
    const names = table.columnNames.map((c) => `"${c}"`).join(', ');
    const values = table.columnNames
      .map((c) => `quote_nullable("${c}"::text)`)
      .join(` || ', ' || `);
    const target = `"${table.name}" (${names})`;
    const rows = await this.sql.unsafe<{ line: string }[]>(
      `SELECT 'INSERT INTO ${target} VALUES (' || ${values} || ');' AS line
       FROM "${AppTable.schemaOf(table.appId)}"."${table.name}" ORDER BY id`,
    );
    return rows.map((r) => r.line);
  }

  private at(table: AppTable) {
    return this.sql`${this.sql(AppTable.schemaOf(table.appId))}.${this.sql(table.name)}`;
  }
}

// community.app_table_marks ↔ AppTableMark: 앱마다 표를 마지막으로 맞춘 보인 순서 (ShownOrder, 2026-11-29)
export class AppTableMarkRepository extends TableRepository<AppTableMarkRow, AppTableMark> {
  protected readonly table = appTableMarks;
  protected readonly noun = '보인 순서';

  protected toEntity(row: AppTableMarkRow): AppTableMark {
    return AppTableMark.restore(row);
  }

  /** 그 앱의 순서 (맞춘 적이 없으면 null). 표 맞추기의 앱 잠금(lockApp) 안에서 읽는다 */
  ofApp(appId: string): Promise<AppTableMark | null> {
    return this.findOne({ app_id: appId });
  }
}
