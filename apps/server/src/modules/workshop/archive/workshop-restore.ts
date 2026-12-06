import { createHash } from 'node:crypto';
import {
  ArchiveBlob,
  type ArchiveFile,
  type ArchiveRow,
  ArchiveTableSet,
  type ArchiveTableSpec,
  RuleViolation,
} from '../../platform';

const spec = (
  name: string,
  label: string,
  refs: ArchiveTableSpec['refs'] = [],
  more: Partial<Pick<ArchiveTableSpec, 'key' | 'spaced'>> = {},
): ArchiveTableSpec => ({
  name,
  table: `workshop.${name}`,
  label,
  key: 'id',
  spaced: true,
  refs,
  ...more,
});

/** 결과물 파일을 가리키는 칸: [표, 해시 칸, 그 파일의 형식을 정하는 칸 또는 정한 형식] */
const FILE_COLUMNS = [
  ['item_versions', 'blob_hash', 'mime'],
  ['item_versions', 'source_blob_hash', 'application/octet-stream'],
  ['card_pages', 'blob_hash', 'image/png'],
] as const;

// 복원에서 workshop의 몫 (작업장 W5, docs/보관형식.md): 템플릿과 그 버전, 작업, 작업이 고른 템플릿, 기억 줄,
// 결과물과 모든 버전, 카드뉴스 장, 버전 검사, 댓글, 넘김(H), 그리고 버전이 가리키는 파일(workshop/files/<sha256>).
// 파일은 이름(해시)과 내용이 맞아야 하고, 버전이 가리키는 파일이 묶음에 없으면 멈춘다.
// 참여자 · 초대 · AI 토큰 · 요청 · 제안 · 검토 · 발행 계획 · 같이 쓰는 초안은 백업에 없다: 복원한 작업에는 관리자만 있다
export class WorkshopRestore extends ArchiveTableSet {
  static readonly FILES = 'workshop/files/';
  private static readonly HASH = /^[0-9a-f]{64}$/;

  /** 넣는 순서: 가리킴을 받는 것 먼저 */
  static readonly SPECS: readonly ArchiveTableSpec[] = [
    spec('templates', '템플릿'),
    spec('template_versions', '템플릿 버전', [['template_id', 'templates', false]], {
      spaced: false,
    }),
    spec('rooms', '작업'),
    spec(
      'room_templates',
      '작업이 고른 템플릿',
      [
        ['room_id', 'rooms', false],
        ['template_id', 'templates', false],
      ],
      { key: null },
    ),
    spec('brief_lines', '기억 줄', [['room_id', 'rooms', false]]),
    spec('items', '결과물', [['room_id', 'rooms', false]]),
    spec(
      'item_versions',
      '결과물 버전',
      [
        ['item_id', 'items', false],
        ['template_version_id', 'template_versions', true],
      ],
      { spaced: false },
    ),
    spec('card_pages', '카드뉴스 장', [['item_version_id', 'item_versions', false]], {
      spaced: false,
    }),
    spec('version_checks', '버전 검사', [
      ['item_version_id', 'item_versions', false],
      ['template_version_id', 'template_versions', false],
    ]),
    spec('comments', '댓글', [
      ['room_id', 'rooms', false],
      ['item_version_id', 'item_versions', true],
    ]),
    spec('handoffs', '넘김', [
      ['from_room_id', 'rooms', false],
      ['to_room_id', 'rooms', false],
      ['item_version_id', 'item_versions', false],
    ]),
  ];

  private constructor(
    rows: ReadonlyMap<string, readonly ArchiveRow[]>,
    private readonly files: readonly ArchiveBlob[],
  ) {
    super(WorkshopRestore.SPECS, rows);
  }

  static read(files: readonly ArchiveFile[]): WorkshopRestore {
    const rows = ArchiveTableSet.tables('workshop', WorkshopRestore.SPECS, files, (path) =>
      path.startsWith(WorkshopRestore.FILES),
    );
    const bodies = new Map<string, Buffer>();
    for (const f of files) {
      if (!f.path.startsWith(WorkshopRestore.FILES)) continue;
      const hash = f.path.slice(WorkshopRestore.FILES.length);
      if (!WorkshopRestore.HASH.test(hash))
        throw new RuleViolation(`파일 이름이 sha256이 아니에요: ${f.path}`);
      if (createHash('sha256').update(f.body).digest('hex') !== hash)
        throw new RuleViolation(`이름과 내용이 다른 파일이에요: ${f.path}`);
      bodies.set(hash, f.body);
    }
    const mimes = new Map<string, string>();
    for (const [table, column, mime] of FILE_COLUMNS)
      for (const row of rows.get(table) ?? []) {
        const hash = row[column];
        if (hash === null || hash === undefined) continue;
        if (typeof hash !== 'string' || !bodies.has(hash))
          throw new RuleViolation(
            `workshop/${table}.json: 묶음에 없는 파일이에요: ${String(hash)}`,
          );
        const own = row[mime];
        if (!mimes.has(hash)) mimes.set(hash, typeof own === 'string' ? own : mime);
      }
    const blobs = [...mimes].map(
      ([hash, mime]) => new ArchiveBlob(bodies.get(hash) as Buffer, mime),
    );
    return new WorkshopRestore(rows, blobs);
  }

  override get blobs(): readonly ArchiveBlob[] {
    return this.files;
  }

  override get notes(): readonly string[] {
    return (this.rows.get('rooms')?.length ?? 0) > 0
      ? ['작업의 참여자 · 초대 · AI 토큰은 백업에 없어요. 회원을 다시 초대해요']
      : [];
  }
}
