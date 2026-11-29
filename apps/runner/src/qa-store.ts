import { randomUUID } from 'node:crypto';
import type { QaApp, QaTable } from './qa-app';

/** QA가 막거나 틀린 요청: 화면 · 함수에는 서버와 같은 상태 번호로 간다 */
export class QaRefused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** 쓰기 한 번의 기록: 어느 표에 무슨 일이 어떤 길로, 됐는지 */
export class QaWrite {
  constructor(
    readonly seq: number,
    readonly table: string,
    readonly op: 'insert' | 'update' | 'delete',
    /** direct(화면) · fn:<이름>(앱 함수) */
    readonly via: string,
    readonly ok: boolean,
    readonly reason: string,
    /** 쓴 줄의 id (표 이벤트를 부를 때) */
    readonly rowId: string | null = null,
  ) {}
}

/** 지금 요청한 사람: 테스트 회원 A · B의 id나 null(방문자), 앱 권한(as: app · 스케줄 · 이벤트)인가 */
export class QaWho {
  constructor(
    readonly member: string | null,
    readonly app = false,
  ) {}
}

type Row = Record<string, unknown> & { id: string; owner: string | null };

// 앱 QA의 데이터 (2026-11-29, docs/스토어.md 16장). 러너의 메모리에만 있는 앱 데이터로, 서버(community 앱 데이터)의 규칙을
// 그대로 따른다: 읽기 anyone · member · owner · admin, 쓰기 member(넣기만) · owner(넣기 + 내 줄 고치기 · 지우기) · admin(회원은 못 씀),
// owner는 넣은 회원 (앱 권한이면 비움), 선언하지 않은 칸은 거절. 쓰기는 모두 길(via)과 함께 적어 기능의 기대와 맞춘다
export class QaStore {
  static readonly A = '00000000-0000-7000-8000-00000000000a';
  static readonly B = '00000000-0000-7000-8000-00000000000b';
  private static readonly LIMIT_MAX = 100;
  private readonly rows = new Map<string, Row[]>();
  readonly writes: QaWrite[] = [];

  constructor(private readonly app: QaApp) {
    for (const name of app.tables.keys()) this.rows.set(name, []);
  }

  list(
    table: string,
    who: QaWho,
    query: {
      filters: readonly [string, string, string][];
      order: string | null;
      limit: number;
      offset: number;
    },
  ): { rows: object[]; more: boolean } {
    const spec = this.table(table);
    let rows = (this.rows.get(table) ?? []).filter(
      (r) => who.app || QaStore.readable(spec, r, who),
    );
    for (const [column, op, raw] of query.filters) {
      const value = column === 'owner' && raw === 'me' ? who.member : raw;
      rows = rows.filter((r) => QaStore.compare(r[column], op, value));
    }
    if (query.order) {
      const [column = 'created_at', dir] = query.order.split('.');
      rows = [...rows].sort((a, b) => {
        const x = String(a[column] ?? '');
        const y = String(b[column] ?? '');
        return (x < y ? -1 : x > y ? 1 : 0) * (dir === 'asc' ? 1 : -1);
      });
    }
    const limit = Math.min(Math.max(1, query.limit), QaStore.LIMIT_MAX);
    const page = rows.slice(query.offset, query.offset + limit);
    return {
      rows: page.map((r) => ({ ...r, mine: who.member !== null && r.owner === who.member })),
      more: rows.length > query.offset + limit,
    };
  }

  insert(table: string, values: unknown, who: QaWho, via: string): object {
    const spec = this.table(table);
    return this.guard(table, 'insert', via, () => {
      if (!who.app && spec.write === 'admin')
        throw new QaRefused(403, `${table}은 관리자만 넣어요`);
      if (!who.app && who.member === null) throw new QaRefused(401, '로그인한 회원만 넣어요');
      const now = new Date().toISOString();
      const row: Row = {
        id: randomUUID(),
        owner: who.app ? null : who.member,
        created_at: now,
        updated_at: now,
        ...this.columns(spec, values),
      };
      this.rows.get(table)?.push(row);
      return { ...row, mine: row.owner !== null && row.owner === who.member };
    });
  }

  update(table: string, id: string, values: unknown, who: QaWho, via: string): object {
    const spec = this.table(table);
    return this.guard(
      table,
      'update',
      via,
      () => {
        const row = this.editable(spec, id, who);
        Object.assign(row, this.columns(spec, values), { updated_at: new Date().toISOString() });
        return { ...row, mine: row.owner === who.member };
      },
      id,
    );
  }

  /** 관리자가 콘솔에서 줄 하나를 지운다: where의 값이 모두 같은 첫 줄 (누가 쓴 줄이든) */
  adminDelete(table: string, where: Record<string, unknown>): object {
    const found = (this.rows.get(table) ?? []).find((r) =>
      Object.entries(where).every(([k, v]) => String(r[k] ?? '') === String(v ?? '')),
    );
    return this.delete(table, found?.id ?? '', new QaWho(null, true), 'admin');
  }

  delete(table: string, id: string, who: QaWho, via: string): object {
    const spec = this.table(table);
    return this.guard(
      table,
      'delete',
      via,
      () => {
        const row = this.editable(spec, id, who);
        const list = this.rows.get(table) ?? [];
        list.splice(list.indexOf(row), 1);
        return {};
      },
      id,
    );
  }

  private editable(spec: QaTable, id: string, who: QaWho): Row {
    const row = (this.rows.get(spec.name) ?? []).find((r) => r.id === id);
    if (row === undefined) throw new QaRefused(404, '없는 줄이에요');
    if (who.app) return row;
    if (spec.write !== 'owner')
      throw new QaRefused(403, `${spec.name}의 줄은 회원이 고치거나 지우지 못해요`);
    if (who.member === null || row.owner !== who.member)
      throw new QaRefused(403, '내가 쓴 줄만 고치거나 지워요');
    return row;
  }

  /** 쓰기 하나를 기록하며 돌린다. 거절도 기록하고 그대로 던진다 */
  private guard<T>(table: string, op: QaWrite['op'], via: string, run: () => T, id?: string): T {
    const seq = this.writes.length + 1;
    try {
      const out = run();
      const made = (out as { id?: unknown }).id;
      const rowId = id ?? (typeof made === 'string' ? made : null);
      this.writes.push(new QaWrite(seq, table, op, via, true, '', rowId));
      return out;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.writes.push(new QaWrite(seq, table, op, via, false, reason));
      throw error;
    }
  }

  private table(name: string): QaTable {
    const spec = this.app.tables.get(name);
    if (spec === undefined) throw new QaRefused(404, `선언하지 않은 표예요: ${name}`);
    return spec;
  }

  private columns(spec: QaTable, values: unknown): Record<string, unknown> {
    if (!values || typeof values !== 'object' || Array.isArray(values))
      throw new QaRefused(400, '넣을 값은 { 칸: 값 } 객체예요');
    const out: Record<string, unknown> = {};
    for (const [column, value] of Object.entries(values)) {
      if (!(column in spec.columns))
        throw new QaRefused(400, `${spec.name}에 없는 칸이에요: ${column}`);
      out[column] = value;
    }
    return out;
  }

  private static readable(spec: QaTable, row: Row, who: QaWho): boolean {
    if (spec.read === 'anyone') return true;
    if (spec.read === 'member') return who.member !== null;
    if (spec.read === 'owner') return who.member !== null && row.owner === who.member;
    return false;
  }

  private static compare(left: unknown, op: string, right: unknown): boolean {
    const a = typeof left === 'number' ? left : String(left ?? '');
    const b = typeof left === 'number' ? Number(right) : String(right ?? '');
    if (op === 'eq') return a === b;
    if (op === 'neq') return a !== b;
    if (op === 'gt') return a > b;
    if (op === 'gte') return a >= b;
    if (op === 'lt') return a < b;
    if (op === 'lte') return a <= b;
    return false;
  }
}
