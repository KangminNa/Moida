import { createHash } from 'node:crypto';
import {
  ArchiveBlob,
  type ArchiveFile,
  ArchivePart,
  FileSniff,
  RuleViolation,
  type Sql,
} from '../../platform';
import { AppDataArchiveQuery } from './app-data-archive.query';
import { AppFile } from './app-file';
import { AppFileRepository } from './app-file.repository';
import { AppTable } from './app-table';
import { AppTableRepository } from './app-table.repository';

/** 보관 파일 하나: 앱 표의 선언과 줄 */
interface RestoredTable {
  path: string;
  appId: string;
  name: string;
  spec: unknown;
  rows: readonly Record<string, unknown>[];
}

/** 보관 파일 하나: 앱이 받은 그림 (칸 종류 file) */
interface RestoredPicture {
  appId: string;
  hash: string;
  mime: string;
  body: Buffer;
}

// 복원에서 community의 몫 (Moida 2 S5 남은 일): 앱 데이터의 표 · 줄 (community/apps/<앱 id>/<표>.json, AppDataArchiveQuery).
// 앱(blog)을 먼저 들여온 뒤 같은 트랜잭션에서 표를 선언대로 만들고(AppTableRepository.ensure) 줄을 id째 넣는다.
// 선언은 지금 규칙(AppTableDeclared)으로 다시 검사하고, 선언 밖의 칸은 넣지 않는다. 이벤트를 남기지 않는다.
// 그림(community/apps/<앱 id>/files/<해시>.<확장자>)은 해시 · 형식을 다시 보고 트랜잭션 전에 저장한 뒤 app_files에 restore로 남긴다
export class AppDataRestore extends ArchivePart {
  private static readonly PATH = /^community\/apps\/([0-9a-f-]{36})\/([a-z][a-z0-9_]*)\.json$/;
  private static readonly PICTURE =
    /^community\/apps\/([0-9a-f-]{36})\/files\/([0-9a-f]{64})\.([a-z]+)$/;
  private static readonly ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  private constructor(
    private readonly tables: readonly RestoredTable[],
    private readonly pictures: readonly RestoredPicture[],
  ) {
    super();
  }

  static read(files: readonly ArchiveFile[]): AppDataRestore {
    const tables: RestoredTable[] = [];
    const pictures: RestoredPicture[] = [];
    for (const file of files) {
      if (!file.path.startsWith('community/')) continue;
      if (AppDataRestore.PICTURE.test(file.path)) {
        pictures.push(AppDataRestore.pictureOf(file));
        continue;
      }
      const [, appId = '', name = ''] = AppDataRestore.PATH.exec(file.path) ?? [];
      if (!appId) throw new RuleViolation(`모르는 파일이에요: ${file.path}`);
      tables.push(AppDataRestore.tableOf(file, appId, name));
    }
    AppDataRestore.assertUnique(
      tables.flatMap((t) => t.rows.map((r) => `${t.appId}:${t.name}:${String(r.id)}`)),
      '앱 데이터 줄 id',
    );
    return new AppDataRestore(tables, pictures);
  }

  private static pictureOf(file: ArchiveFile): RestoredPicture {
    const [, appId = '', hash = '', extension] = AppDataRestore.PICTURE.exec(file.path) ?? [];
    if (createHash('sha256').update(file.body).digest('hex') !== hash)
      throw new RuleViolation(`${file.path}: 내용이 파일 이름의 해시와 달라요`);
    const mime = FileSniff.mimeOf(file.body);
    if (!mime || AppFile.EXTENSIONS[mime] !== extension)
      throw new RuleViolation(`${file.path}: 확장자와 다른 형식의 파일이에요`);
    if (file.body.length > AppFile.MAX_BYTES)
      throw new RuleViolation(`${file.path}: 그림이 너무 커요`);
    return { appId, hash, mime, body: file.body };
  }

  private static tableOf(file: ArchiveFile, appId: string, name: string): RestoredTable {
    let json: Record<string, unknown>;
    try {
      json = JSON.parse(AppDataRestore.textOf(file)) as Record<string, unknown>;
    } catch {
      throw new RuleViolation(`${file.path}: JSON으로 읽을 수 없어요`);
    }
    // 옛 이름(cairn_)의 앞 키도 읽는다 (다른 보관 파일과 같은 규칙)
    const type = json.moida_type ?? json.cairn_type;
    const format = json.moida_format ?? json.cairn_format;
    if (type !== AppDataArchiveQuery.TYPE)
      throw new RuleViolation(`${file.path}: 종류가 ${AppDataArchiveQuery.TYPE}이어야 해요`);
    if (Number(format) > AppDataArchiveQuery.FORMAT)
      throw new RuleViolation(`${file.path}: 더 새로운 형식이에요 (${String(format)})`);
    if (json.app_id !== appId || json.table !== name)
      throw new RuleViolation(`${file.path}: 앱 id · 표 이름이 경로와 달라요`);
    if ((json.spec as { write?: unknown } | null)?.write !== 'admin')
      throw new RuleViolation(`${file.path}: 회원이 쓰는 표는 보관 형식에 없어요`);
    try {
      AppTable.open('00000000-0000-7000-8000-000000000000', appId, name, json.spec, 1, new Date());
    } catch (e) {
      throw new RuleViolation(`${file.path}: ${e instanceof Error ? e.message : String(e)}`);
    }
    const rows = Array.isArray(json.rows) ? (json.rows as Record<string, unknown>[]) : null;
    if (rows === null || rows.some((r) => typeof r !== 'object' || r === null))
      throw new RuleViolation(`${file.path}: rows는 줄의 목록이어야 해요`);
    if (rows.some((r) => typeof r.id !== 'string' || !AppDataRestore.ID.test(r.id)))
      throw new RuleViolation(`${file.path}: 줄마다 id(UUID)가 있어야 해요`);
    return { path: file.path, appId, name, spec: json.spec, rows };
  }

  get counts(): ReadonlyMap<string, number> {
    return AppDataRestore.present([
      ['앱 데이터 표', this.tables.length],
      ['앱 데이터 줄', this.tables.reduce((n, t) => n + t.rows.length, 0)],
      ['앱 그림', this.pictures.length],
    ]);
  }

  override get blobs(): readonly ArchiveBlob[] {
    return this.pictures.map((p) => new ArchiveBlob(p.body, p.mime));
  }

  /** 있는 앱 표의 수. 끝날 때까지 새 표가 끼어들지 못하게 잠근다 */
  async existing(tx: Sql): Promise<ReadonlyMap<string, number>> {
    await tx`LOCK TABLE community.app_tables IN SHARE ROW EXCLUSIVE MODE`;
    const [row] = await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM community.app_tables`;
    return AppDataRestore.present([['앱 데이터 표', Number(row?.n)]]);
  }

  async write(tx: Sql, spaceId: string): Promise<readonly string[]> {
    const now = new Date();
    const repo = new AppTableRepository(tx);
    for (const t of this.tables) {
      const table = AppTable.open(spaceId, t.appId, t.name, t.spec, 1, now);
      await repo.ensure(table);
      await repo.save(table);
      const columns = table.columnNames;
      for (const raw of t.rows) {
        const row = Object.fromEntries(
          columns.filter((c) => c in raw).map((c) => [c, raw[c] as string]),
        );
        await tx`INSERT INTO ${tx(AppTable.schemaOf(t.appId))}.${tx(t.name)} ${tx(row)}`;
      }
    }
    const files = new AppFileRepository(tx);
    for (const p of this.pictures) {
      const blob = { hash: p.hash, mime: p.mime, size: p.body.length };
      await files.save(AppFile.receive(spaceId, p.appId, blob, 'restore', null, now));
    }
    return [];
  }
}
