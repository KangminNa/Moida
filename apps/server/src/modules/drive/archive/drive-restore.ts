import { createHash } from 'node:crypto';
import {
  ArchiveBlob,
  type ArchiveFile,
  type ArchiveRow,
  ArchiveTableSet,
  type ArchiveTableSpec,
  RuleViolation,
} from '../../platform';

// 복원에서 drive의 몫 (파일 D1, docs/보관형식.md): 폴더 · 파일 · 버전과 버전이 가리키는 파일(drive/files/<sha256>).
// 파일은 이름(해시)과 내용이 맞아야 하고, 버전이 가리키는 파일이 묶음에 없으면 멈춘다.
// 폴더는 같은 표의 부모를 가리킨다: 한 문장으로 넣으므로 줄의 차례와 상관없이 맞춰진다
export class DriveRestore extends ArchiveTableSet {
  static readonly FILES = 'drive/files/';
  private static readonly HASH = /^[0-9a-f]{64}$/;

  /** 넣는 순서: 가리킴을 받는 것 먼저 */
  static readonly SPECS: readonly ArchiveTableSpec[] = [
    {
      name: 'folders',
      table: 'drive.folders',
      label: '폴더',
      key: 'id',
      spaced: true,
      refs: [['parent_id', 'folders', true]],
    },
    {
      name: 'files',
      table: 'drive.files',
      label: '파일',
      key: 'id',
      spaced: true,
      refs: [['folder_id', 'folders', true]],
    },
    {
      name: 'file_revisions',
      table: 'drive.file_revisions',
      label: '파일 버전',
      key: 'id',
      spaced: false,
      refs: [['file_id', 'files', false]],
    },
  ];

  private constructor(
    rows: ReadonlyMap<string, readonly ArchiveRow[]>,
    private readonly files: readonly ArchiveBlob[],
  ) {
    super(DriveRestore.SPECS, rows);
  }

  static read(files: readonly ArchiveFile[]): DriveRestore {
    const rows = ArchiveTableSet.tables('drive', DriveRestore.SPECS, files, (path) =>
      path.startsWith(DriveRestore.FILES),
    );
    const bodies = new Map<string, Buffer>();
    for (const f of files) {
      if (!f.path.startsWith(DriveRestore.FILES)) continue;
      const hash = f.path.slice(DriveRestore.FILES.length);
      if (!DriveRestore.HASH.test(hash))
        throw new RuleViolation(`파일 이름이 sha256이 아니에요: ${f.path}`);
      if (createHash('sha256').update(f.body).digest('hex') !== hash)
        throw new RuleViolation(`이름과 내용이 다른 파일이에요: ${f.path}`);
      bodies.set(hash, f.body);
    }
    const mimes = new Map<string, string>();
    for (const table of ['files', 'file_revisions'])
      for (const row of rows.get(table) ?? []) {
        const hash = row.blob_hash;
        if (hash === null || hash === undefined) continue;
        if (typeof hash !== 'string' || !bodies.has(hash))
          throw new RuleViolation(`drive/${table}.json: 묶음에 없는 파일이에요: ${String(hash)}`);
        if (!mimes.has(hash))
          mimes.set(hash, typeof row.mime === 'string' ? row.mime : 'application/octet-stream');
      }
    const blobs = [...mimes].map(
      ([hash, mime]) => new ArchiveBlob(bodies.get(hash) as Buffer, mime),
    );
    return new DriveRestore(rows, blobs);
  }

  override get blobs(): readonly ArchiveBlob[] {
    return this.files;
  }
}
