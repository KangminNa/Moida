import type { Sql } from '../base/database';
import { RuleViolation } from '../base/errors';
import { ArchiveFile } from './archive-file';

/** 보관 파일의 표 한 줄: 칸 이름 → 값 (Postgres의 to_jsonb 그대로) */
export type ArchiveRow = Readonly<Record<string, unknown>>;

// 표 하나 = 보관 파일 하나 (작업장 W5, docs/보관형식.md): 줄마다 JSON 객체 하나인 목록 (community/apps/<표>.json과 같은 방식).
// 내보내기는 모듈이 `SELECT to_jsonb(t) - 'space_id'`로 읽어 넘기고, 복원은 jsonb_populate_recordset이 칸의 형(jsonb · 배열 · 시각)을
// 그대로 되살린다. 칸을 손으로 옮겨 적지 않으므로 칸이 늘어도 고칠 곳이 없다.
// 모르는 칸(더 새로운 Moida의 백업)은 조용히 버리지 않고 멈춘다. 공간은 파일에 적지 않고 들여올 공간으로 채운다
export class ArchiveTable {
  /** 한 문장으로 넣는 줄 수. 같은 표 안의 참조(카드의 replaced_by)가 문장 끝에 검사되도록 크게 둔다 */
  private static readonly BATCH = 100_000;

  /** 줄들 → 보관 파일 (줄마다 한 행이라 diff로 읽힌다) */
  static file(path: string, rows: readonly ArchiveRow[]): ArchiveFile {
    if (rows.length === 0) return ArchiveFile.text(path, '[]\n');
    return ArchiveFile.text(path, `[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`);
  }

  /** 보관 파일 → 줄들. 객체의 목록이 아니면 멈춘다. 파일이 없으면 빈 목록 */
  static rows(file: ArchiveFile | undefined): ArchiveRow[] {
    if (!file) return [];
    let parsed: unknown;
    try {
      parsed = JSON.parse(file.asText());
    } catch {
      throw new RuleViolation(`${file.path}: JSON으로 읽을 수 없어요`);
    }
    if (!Array.isArray(parsed)) throw new RuleViolation(`${file.path}: 줄의 목록이 아니에요`);
    for (const row of parsed)
      if (row === null || typeof row !== 'object' || Array.isArray(row))
        throw new RuleViolation(`${file.path}: 줄이 객체가 아니에요`);
    return parsed as ArchiveRow[];
  }

  /** 줄의 글자 칸 하나 (id · 참조). 없거나 글자가 아니면 멈춘다 */
  static text(row: ArchiveRow, column: string, path: string): string {
    const value = row[column];
    if (typeof value !== 'string' || value === '')
      throw new RuleViolation(`${path}: ${column} 칸이 비었어요`);
    return value;
  }

  /**
   * 줄들을 그 표에 넣는다 (복원의 쓰기, 부르는 모듈의 스키마만). spaceId가 있으면 space_id 칸을 채운다.
   * 표에 없는 칸이 있으면 멈춘다 (트랜잭션이 함께 되돌린다)
   */
  static async insert(
    tx: Sql,
    table: string,
    rows: readonly ArchiveRow[],
    spaceId: string | null,
  ): Promise<void> {
    if (rows.length === 0) return;
    const [schema = '', name = ''] = table.split('.');
    const columns: { column_name: string }[] = await tx`
      SELECT column_name FROM information_schema.columns
      WHERE table_schema = ${schema} AND table_name = ${name}`;
    const known = new Set(columns.map((c) => c.column_name));
    for (const row of rows)
      for (const key of Object.keys(row))
        if (!known.has(key) || key === 'space_id')
          throw new RuleViolation(`${table}에 넣을 수 없는 칸이에요: ${key}`);
    const full = spaceId === null ? rows : rows.map((r) => ({ ...r, space_id: spaceId }));
    for (let i = 0; i < full.length; i += ArchiveTable.BATCH) {
      const batch = JSON.stringify(full.slice(i, i + ArchiveTable.BATCH));
      await tx`
        INSERT INTO ${tx(table)}
        SELECT * FROM jsonb_populate_recordset(NULL::${tx(table)}, ${batch}::text::jsonb)`;
    }
  }
}
