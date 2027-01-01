import { createHash } from 'node:crypto';
import {
  ArchiveBlob,
  type ArchiveFile,
  type ArchiveRow,
  ArchiveTable,
  ArchiveTableSet,
  type ArchiveTableSpec,
  RuleViolation,
  type SecretBox,
  type Sql,
} from '../../platform';
import { SessionPushInput } from '../push/session-push.input';
import { SessionRaw } from '../push/session-raw';

// 복원에서 session의 몫 (S1f, docs/보관형식.md): 세션 표와 세션마다 원본(session/raw/<id>.jsonl).
// 원본은 받기와 같은 크기(256KB)로 나눠 지금 서버 키로 잠근 조각이 된다. 정리본은 비워 두고(parse_rev 0)
// 서버가 시작할 때 원본에서 다시 만든다 (SessionReparseService). 원본 길이가 raw_bytes와 다르면 멈춘다
export class SessionRestore extends ArchiveTableSet {
  static readonly DIR = 'session';
  private static readonly RAW = `${SessionRestore.DIR}/raw/`;
  private static readonly ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  static readonly SPECS: readonly ArchiveTableSpec[] = [
    {
      name: 'sessions',
      table: 'session.sessions',
      label: '세션',
      key: 'id',
      spaced: true,
      refs: [['parent_id', 'sessions', true]],
    },
    {
      name: 'share_marks',
      table: 'session.share_marks',
      label: '보내지 않는 세션',
      key: 'id',
      spaced: true,
      refs: [['session_id', 'sessions', false]],
    },
    {
      name: 'rules',
      table: 'session.rules',
      label: '되풀이된 지적',
      key: 'id',
      spaced: true,
      refs: [['replaced_by', 'rules', true]],
    },
    {
      name: 'rule_proofs',
      table: 'session.rule_proofs',
      label: '지적의 근거',
      key: 'id',
      spaced: true,
      refs: [
        ['rule_id', 'rules', false],
        ['session_id', 'sessions', false],
      ],
    },
    {
      name: 'notes',
      table: 'session.notes',
      label: '세션의 결론',
      key: 'id',
      spaced: true,
      refs: [
        ['session_id', 'sessions', false],
        ['replaced_by', 'notes', true],
        ['ended_session_id', 'sessions', true],
      ],
    },
  ];

  private constructor(
    rows: ReadonlyMap<string, readonly ArchiveRow[]>,
    private readonly chunks: readonly ArchiveRow[],
    private readonly sealed: readonly ArchiveBlob[],
  ) {
    super(SessionRestore.SPECS, rows);
  }

  static rawPath(sessionId: string): string {
    return `${SessionRestore.RAW}${sessionId}.jsonl`;
  }

  static read(files: readonly ArchiveFile[], box: SecretBox): SessionRestore {
    const tables = ArchiveTableSet.tables(SessionRestore.DIR, SessionRestore.SPECS, files, (path) =>
      path.startsWith(SessionRestore.RAW),
    );
    const raws = new Map<string, Buffer>();
    for (const f of files) {
      if (!f.path.startsWith(SessionRestore.RAW)) continue;
      const id = f.path.slice(SessionRestore.RAW.length).replace(/\.jsonl$/, '');
      if (!SessionRestore.ID.test(id) || SessionRestore.rawPath(id) !== f.path)
        throw new RuleViolation(`세션 원본의 이름이 틀렸어요: ${f.path}`);
      raws.set(id, f.body);
    }
    // 끝난 세션을 적기 전(2026)의 묶음에는 그 칸이 없다
    const notes = (tables.get('notes') ?? []).map((row) => ({ ended_session_id: null, ...row }));
    const sessions: ArchiveRow[] = [];
    const chunks: ArchiveRow[] = [];
    const sealed: ArchiveBlob[] = [];
    for (const row of tables.get('sessions') ?? []) {
      const id = ArchiveTable.text(row, 'id', 'session/sessions.json');
      const raw = raws.get(id) ?? Buffer.alloc(0);
      raws.delete(id);
      if (raw.length !== Number(row.raw_bytes))
        throw new RuleViolation(
          `세션 ${id}의 원본 길이가 raw_bytes와 달라요 (${raw.length} ≠ ${String(row.raw_bytes)})`,
        );
      sessions.push({ ...row, parse_rev: 0, line_count: 0, parse_state: null });
      for (let from = 0; from < raw.length; from += SessionPushInput.CHUNK_MAX) {
        const to = Math.min(raw.length, from + SessionPushInput.CHUNK_MAX);
        const body = SessionRaw.pack(box, raw.subarray(from, to));
        const hash = createHash('sha256').update(body).digest('hex');
        sealed.push(new ArchiveBlob(body, SessionRaw.MIME));
        chunks.push({
          session_id: id,
          from_byte: from,
          to_byte: to,
          blob_hash: hash,
          created_at: row.created_at,
        });
      }
    }
    const [stray] = raws.keys();
    if (stray !== undefined)
      throw new RuleViolation(`세션 표에 없는 원본이에요: ${SessionRestore.rawPath(stray)}`);
    return new SessionRestore(
      new Map([
        ['sessions', sessions],
        ['share_marks', tables.get('share_marks') ?? []],
        ['rules', tables.get('rules') ?? []],
        ['rule_proofs', tables.get('rule_proofs') ?? []],
        ['notes', notes],
      ]),
      chunks,
      sealed,
    );
  }

  override get blobs(): readonly ArchiveBlob[] {
    return this.sealed;
  }

  override async write(tx: Sql, spaceId: string): Promise<readonly string[]> {
    await super.write(tx, spaceId);
    await ArchiveTable.insert(tx, 'session.raw_chunks', this.chunks, null);
    const n = this.rows.get('sessions')?.length ?? 0;
    return n === 0 ? [] : [`세션 ${n}개의 정리본은 다음에 서버가 시작할 때 원본에서 다시 만들어요`];
  }
}
