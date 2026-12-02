import type { AppTableRow } from '../community.tables';

// 앱 데이터의 응답 (스토어 12.4). 줄의 칸은 앱이 선언한 것이라 이름 → 값 그대로 싣는다.
// 회원 쪽에는 쓴 회원의 id를 싣지 않고 내 줄인지(mine)만 알린다 (id에는 가입한 때가 들어 있다). 관리자에게는 owner까지

/** 표에서 읽은 줄 하나: 붙인 칸(id · owner · created_at · updated_at)과 선언한 칸 */
export type AppDataRow = Readonly<Record<string, unknown>>;

function shown(row: AppDataRow, memberId: string | null, admin: boolean) {
  const { owner, ...rest } = row;
  return {
    ...rest,
    ...(admin ? { owner: owner ?? null } : {}),
    mine: memberId !== null && owner === memberId,
  };
}

/** 줄 하나 (만들거나 고친 결과) */
export class AppRowView {
  constructor(
    private readonly row: AppDataRow,
    private readonly memberId: string | null,
    private readonly admin = false,
  ) {}

  toJSON() {
    return shown(this.row, this.memberId, this.admin);
  }
}

/** 줄 목록. more: 뒤에 줄이 더 있다 (offset을 limit만큼 올려 읽는다) */
export class AppRowsView {
  constructor(
    private readonly rows: readonly AppDataRow[],
    private readonly more: boolean,
    private readonly memberId: string | null,
    private readonly admin = false,
  ) {}

  toJSON() {
    return {
      rows: this.rows.map((row) => shown(row, this.memberId, this.admin)),
      more: this.more,
    };
  }
}

/** 관리자의 표 목록: 선언 · 열려 있는지 · 줄 수 (한도까지만 센다) */
export class AppTablesView {
  constructor(private readonly tables: readonly (Readonly<AppTableRow> & { rows: number })[]) {}

  toJSON() {
    return {
      tables: this.tables.map((t) => ({
        name: t.name,
        columns: t.columns as Record<string, string>,
        read: t.read_rule,
        write: t.write_rule,
        publish: t.publish,
        history: t.history,
        feed: (t.feed as { title: string; summary: string | null; path: string } | null) ?? null,
        open: t.open,
        appliedSeq: t.applied_seq,
        rows: t.rows,
      })),
    };
  }
}

/** 대화의 get_settings app_data: 줄을 넣을 수 있는 표 (공간의 열린 표) */
export class AppDataSettingsView {
  constructor(private readonly tables: readonly Readonly<AppTableRow>[]) {}

  toJSON() {
    return {
      app_data: this.tables.map((t) => ({
        app_id: t.app_id,
        table: t.name,
        columns: t.columns as Record<string, string>,
        read: t.read_rule,
        write: t.write_rule,
        publish: t.publish,
      })),
    };
  }
}

/** 넣은 줄 수 (관리자 · 승인받은 에이전트의 넣기) */
export class AppRowsAddedView {
  constructor(
    private readonly table: string,
    private readonly added: number,
  ) {}

  toJSON() {
    return { table: this.table, added: this.added };
  }
}

/** 에이전트가 쓴 임시 줄 (MCP app_row_save) */
export class AppRowSavedView {
  constructor(
    private readonly table: string,
    private readonly rowId: string,
    private readonly created: boolean,
  ) {}

  toJSON() {
    return {
      table: this.table,
      row_id: this.rowId,
      status: 'draft',
      created: this.created,
      note: '임시 줄이라 방문자에게 보이지 않는다. 공개하려면 app_row_publish로 승인을 올린다',
    };
  }
}

/** 줄 하나의 기록 (고치기 · 지우기 전 모습, 최근 것부터) */
export class AppRowHistoryView {
  constructor(private readonly entries: readonly AppDataRow[]) {}

  toJSON() {
    return {
      history: this.entries.map((e) => ({
        change: String(e.change),
        data: e.data as Record<string, unknown>,
        at: (e.at as Date).toISOString(),
      })),
    };
  }
}

/** 앱의 RSS 줄 (웹이 rss.xml로 그린다): 공개한 줄의 제목 · 요약 · 앱 안 주소 */
export class AppFeedView {
  constructor(
    private readonly table: string | null,
    private readonly path: string | null,
    private readonly rows: readonly AppDataRow[],
  ) {}

  toJSON() {
    const path = this.path;
    return {
      table: this.table,
      items: this.rows.map((r) => ({
        id: String(r.id),
        title: String(r.title ?? ''),
        summary: r.summary == null ? null : String(r.summary),
        path: path === null ? null : path.replace('{id}', String(r.id)),
        publishedAt: (r.published_at as Date | null)?.toISOString() ?? null,
        updatedAt: (r.updated_at as Date).toISOString(),
      })),
    };
  }
}

/** 관리자가 id로 찾은 공개하는 표의 줄 하나 (승인 화면, 쓴 회원까지) */
export class AppRowFoundView {
  constructor(
    private readonly appId: string,
    private readonly table: string,
    private readonly row: AppDataRow,
  ) {}

  toJSON() {
    return { appId: this.appId, table: this.table, row: { ...this.row } as AppDataRow };
  }
}
