import type { Sql } from '../base/database';
import { RuleViolation } from '../base/errors';
import type { ArchiveFile } from './archive-file';
import { ArchivePart } from './archive-part';
import { type ArchiveRow, ArchiveTable } from './archive-table';

/** 모듈이 복원에 내놓는 표 하나 (기반 클래스와의 약속): 보관 파일 이름 · 표 · 미리 보기 이름 · 열쇠 · 묶음 안의 가리킴 */
export interface ArchiveTableSpec {
  /** 보관 파일 `<모듈>/<name>.json` */
  readonly name: string;
  /** `<스키마>.<표>` (부르는 모듈의 스키마) */
  readonly table: string;
  readonly label: string;
  /** 겹치면 안 되는 칸 (없으면 null) */
  readonly key: string | null;
  /** space_id 칸이 있는 표인가 (들여올 공간으로 채운다) */
  readonly spaced: boolean;
  /** [칸, 가리키는 표의 name, 비어도 되는가] */
  readonly refs: readonly (readonly [string, string, boolean])[];
}

// 표 여러 개로 된 모듈의 복원 몫 (작업장 W5: search · workshop). 표마다 보관 파일 하나(ArchiveTable)이고,
// 읽을 때 열쇠가 겹치는지와 묶음 안에서 가리키는 줄이 있는지 본다. 넣는 순서는 specs의 순서다 (가리킴을 받는 것 먼저).
// 모듈 폴더(prefix) 안의 모르는 파일은 멈춘다. 파일(files/ 아래 같은 것)을 더 가진 모듈은 상속해 blobs · ownsPath를 더한다
export class ArchiveTableSet extends ArchivePart {
  protected constructor(
    private readonly specs: readonly ArchiveTableSpec[],
    protected readonly rows: ReadonlyMap<string, readonly ArchiveRow[]>,
  ) {
    super();
  }

  /** 모듈 폴더의 표들을 읽고 검사한다. extra: 표가 아닌데 이 폴더에 있어도 되는 경로 */
  protected static tables(
    prefix: string,
    specs: readonly ArchiveTableSpec[],
    files: readonly ArchiveFile[],
    extra: (path: string) => boolean = () => false,
  ): Map<string, ArchiveRow[]> {
    const byPath = new Map(files.map((f) => [f.path, f]));
    const pathOf = (spec: ArchiveTableSpec) => `${prefix}/${spec.name}.json`;
    const known = new Set(specs.map(pathOf));
    for (const f of files)
      if (f.path.startsWith(`${prefix}/`) && !known.has(f.path) && !extra(f.path))
        throw new RuleViolation(`모르는 보관 파일이에요: ${f.path}`);
    const rows = new Map(specs.map((s) => [s.name, ArchiveTable.rows(byPath.get(pathOf(s)))]));
    const keys = new Map<string, Set<string>>();
    for (const spec of specs) {
      if (spec.key === null) continue;
      const key = spec.key;
      const values = (rows.get(spec.name) ?? []).map((r) =>
        ArchiveTable.text(r, key, pathOf(spec)),
      );
      ArchiveTableSet.assertUnique(values, `${spec.label} ${key}`);
      keys.set(spec.name, new Set(values));
    }
    for (const spec of specs)
      for (const [column, target, optional] of spec.refs)
        for (const row of rows.get(spec.name) ?? []) {
          const value = row[column];
          if (value === null && optional) continue;
          if (typeof value !== 'string' || !keys.get(target)?.has(value))
            throw new RuleViolation(
              `${pathOf(spec)}: 묶음에 없는 ${column}이에요: ${String(value)}`,
            );
        }
    return rows;
  }

  get counts(): ReadonlyMap<string, number> {
    return ArchiveTableSet.present(
      this.specs.map((s) => [s.label, this.rows.get(s.name)?.length ?? 0] as const),
    );
  }

  /** 표마다 있는 줄 수. 끝날 때까지 새 줄이 끼어들지 못하게 잠근다 */
  async existing(tx: Sql): Promise<ReadonlyMap<string, number>> {
    const found: (readonly [string, number])[] = [];
    for (const spec of this.specs) {
      await tx`LOCK TABLE ${tx(spec.table)} IN SHARE ROW EXCLUSIVE MODE`;
      const [row] = await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM ${tx(spec.table)}`;
      found.push([spec.label, row?.n ?? 0]);
    }
    return ArchiveTableSet.present(found);
  }

  async write(tx: Sql, spaceId: string): Promise<readonly string[]> {
    for (const spec of this.specs)
      await ArchiveTable.insert(
        tx,
        spec.table,
        this.rows.get(spec.name) ?? [],
        spec.spaced ? spaceId : null,
      );
    return [];
  }
}
