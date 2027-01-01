import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import {
  ArchiveFile,
  ArchiveRestoreService,
  Database,
  SystemActor,
  ZipReader,
} from '../modules/platform';
import { ApiClient, type ApiResult, type TestUser } from './api-client';
import { FreshDatabase } from './fresh-database';

// 백업의 세션 (S1f, docs/보관형식.md): 세션 표 JSON + 세션마다 원본(잠그지 않은 바이트).
// 빈 Moida에 복원하면 정리본은 비어 있고(parse_rev 0), 서버가 다시 뜰 때 원본에서 다시 만든다. 원본 길이가 다르면 거절한다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

const system = new SystemActor();

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const say = (sessionId: string, uuid: string, text: string) =>
  JSON.stringify({
    sessionId,
    cwd: '/w/app',
    gitBranch: 'main',
    version: '2.1.300',
    type: 'user',
    uuid,
    timestamp: '2026-12-16T00:00:01Z',
    message: { role: 'user', content: text },
  });

/** 새 DB와 새 파일 폴더로 뜬 Moida 하나 */
class Moida {
  private constructor(
    readonly database: FreshDatabase,
    readonly blobs: string,
    readonly api: ApiClient,
    readonly owner: TestUser,
  ) {}

  static async boot(name: string): Promise<Moida> {
    const database = await FreshDatabase.create(`moida_session_${name}`);
    const blobs = await mkdtemp(join(tmpdir(), 'moida-session-'));
    return Moida.on(database, blobs);
  }

  private static async on(database: FreshDatabase, blobs: string): Promise<Moida> {
    const before = [process.env.MOIDA_BLOBS_DIR, process.env.DATABASE_URL];
    process.env.MOIDA_BLOBS_DIR = blobs;
    process.env.DATABASE_URL = database.url;
    const api = await ApiClient.start();
    [process.env.MOIDA_BLOBS_DIR, process.env.DATABASE_URL] = before;
    const owner = await api.signIn();
    await api.useSiteUrl(owner);
    return new Moida(database, blobs, api, owner);
  }

  /** 같은 DB · 파일 폴더로 서버를 다시 띄운다 (시작할 때의 다시 파싱) */
  async restart(): Promise<Moida> {
    await this.api.close();
    return Moida.on(this.database, this.blobs);
  }

  async restore(files: readonly ArchiveFile[]) {
    const [space] = await this.api.service(Database).sql`SELECT id FROM account.spaces`;
    return this.api.service(ArchiveRestoreService).apply(system, String(space?.id), files);
  }

  async close(): Promise<void> {
    await this.api.close();
    await this.database.drop();
    await rm(this.blobs, { recursive: true, force: true });
  }

  async device(name: string, scopes: string[]): Promise<string> {
    const token = await this.api.connectDevice(this.owner, name);
    const devices = ok(await this.api.get('/api/devices', this.owner)).devices as Json[];
    const found = devices.find((d) => d.name === name);
    assert.ok(found);
    ok(
      await this.api.request('PATCH', `/api/devices/${found.id}`, this.owner, {
        scopes,
        version: found.version,
      }),
    );
    return token;
  }

  async push(token: string, fileKey: string, from: number, data: Buffer): Promise<Json> {
    const res = await this.api.mcp(token, 'tools/call', {
      name: 'session_push',
      arguments: {
        request_id: randomUUID(),
        tool: 'claude_code',
        file_key: fileKey,
        from_byte: from,
        data: data.toString('base64'),
      },
    });
    const result = res.json().result as { isError?: boolean; structuredContent?: Json } | undefined;
    assert.ok(result && !result.isError, res.text);
    return result.structuredContent as Json;
  }

  async download(): Promise<Buffer> {
    const res = await fetch(`${this.api.baseUrl}/api/archive.zip`, {
      headers: { cookie: this.owner.header },
    });
    assert.equal(res.status, 200);
    return Buffer.from(await res.arrayBuffer());
  }
}

/** 다시 뜬 서버가 원본에서 정리본을 다 만들 때까지 (시작을 막지 않고 돈다) */
async function readLines(m: Moida, id: string): Promise<Json> {
  for (let i = 0; i < 50; i++) {
    const body = ok(await m.api.get(`/api/sessions/${id}/lines?from_seq=1`, m.owner));
    if (body.lines.length > 0) return body;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail('정리본을 다시 만들지 않았어요');
}

let source: Moida;
let first: string;
let firstFile: Buffer;

before(async () => {
  source = await Moida.boot('source');
  const pusher = await source.device('세션 기기', ['sessions']);
  firstFile = Buffer.from(
    `${say('s-1', 'u1', '로그인 고치기')}\n${say('s-1', 'u2', '테스트도 돌려 줘')}\n`,
  );
  first = String((await source.push(pusher, 'a.jsonl', 0, firstFile.subarray(0, 30))).sessionId);
  await source.push(pusher, 'a.jsonl', 30, firstFile.subarray(30));
  await source.push(pusher, 'b.jsonl', 0, Buffer.from(`${say('s-2', 'u1', '배포 확인')}\n`));
});
after(async () => {
  await source.close();
});

describe('백업의 세션 (S1f)', () => {
  test('내려받기 → 빈 Moida에 복원 → 원본에서 정리본을 다시 만든다. 보내지 않기로 한 것도 지킨다 (F3)', async () => {
    await source.api.service(Database).sql`
      INSERT INTO session.share_marks (id, space_id, session_id, mark, n, plan_id, device_id, created_at)
      SELECT gen_random_uuid(), space_id, id, m.mark, m.n, gen_random_uuid(), gen_random_uuid(), now()
        FROM session.sessions, (VALUES ('withhold', NULL::int), ('misfit', 1)) AS m(mark, n)
       WHERE id = ${first}`;
    // 되풀이된 지적: 사람이 고쳐 새 줄로 바뀐 것과 근거까지 (docs/세션.md 12장)
    await source.api.service(Database).sql`
      WITH fresh AS (
        INSERT INTO session.rules (id, space_id, rule, state, written_by, active_at, created_at, updated_at)
        SELECT gen_random_uuid(), space_id, '표로 답한다', 'active', 'person', now(), now(), now()
          FROM session.sessions WHERE id = ${first} RETURNING id, space_id), old AS (
        INSERT INTO session.rules (id, space_id, rule, state, written_by, closed_by, replaced_by, created_at, updated_at)
        SELECT gen_random_uuid(), space_id, '짧게 답한다', 'off', 'ai', 'person', id, now(), now()
          FROM fresh RETURNING id, space_id)
      INSERT INTO session.rule_proofs (id, space_id, rule_id, session_id, n, talk_id, kind, said, said_at, created_at)
      SELECT gen_random_uuid(), space_id, id, ${first}, 1, ${first}, 'said', '짧게 해', now(), now() FROM old`;
    // 결론: 사람이 고쳐 새 줄로 바뀐 것 (13장)
    await source.api.service(Database).sql`
      WITH fresh AS (
        INSERT INTO session.notes (id, space_id, session_id, from_n, n, kind, note, state, written_by, created_at, updated_at)
        SELECT gen_random_uuid(), space_id, id, 1, 2, 'decided', '로그인은 비밀번호로만', 'active', 'person', now(), now()
          FROM session.sessions WHERE id = ${first} RETURNING id, space_id, session_id)
      INSERT INTO session.notes (id, space_id, session_id, from_n, n, kind, note, state, written_by, closed_by, replaced_by, created_at, updated_at)
      SELECT gen_random_uuid(), space_id, session_id, 1, 2, 'made', '로그인을 고쳤다', 'off', 'ai', 'person', id, now(), now() FROM fresh`;
    // 다른 세션에서 끝난 남은 일 (13c장)
    await source.api.service(Database).sql`
      INSERT INTO session.notes (id, space_id, session_id, from_n, n, kind, note, state, written_by, closed_by, ended_session_id, ended_n, ended_how, created_at, updated_at)
      SELECT gen_random_uuid(), space_id, ${first}, 1, 2, 'left', '테스트가 남음', 'off', 'ai', 'ai', id, 1, 'done', now(), now()
        FROM session.sessions WHERE id <> ${first} LIMIT 1`;
    const zip = await source.download();
    const files = new Map([...ZipReader.read(zip)].filter(([p]) => p.startsWith('session/')));
    const rows = JSON.parse(String(files.get('session/sessions.json'))) as Json[];
    assert.equal(rows.length, 2);
    assert.ok(rows.every((r) => !('space_id' in r) && !('parse_state' in r)));
    assert.deepEqual(files.get(`session/raw/${first}.jsonl`), firstFile, '잠그지 않은 원래 바이트');

    let target = await Moida.boot('target');
    try {
      await target.restore(ArchiveFile.unzip(zip));
      const [row] = await target.api.service(Database)
        .sql`SELECT parse_rev, line_count FROM session.sessions WHERE id = ${first}`;
      assert.deepEqual([row?.parse_rev, row?.line_count], [0, 0], '정리본은 비운 채');
      const held = ok(await target.api.get('/api/sessions/withheld', target.owner));
      assert.deepEqual(
        held.sessions.map((s: Json) => s.sessionId),
        [first],
      );
      const { rules } = ok(await target.api.get('/api/session-rules', target.owner));
      assert.deepEqual(
        rules.map((r: Json) => [r.rule, r.state, r.proofs[0]?.said]),
        [['표로 답한다', 'active', '짧게 해']],
      );
      const kept = await target.api.service(Database).sql`
        SELECT note, state, replaced_by IS NOT NULL AS replaced, ended_how FROM session.notes ORDER BY state, note COLLATE "C"`;
      assert.deepEqual(
        kept.map((r) => [r.note, r.state, r.replaced, r.ended_how]),
        [
          ['로그인은 비밀번호로만', 'active', false, null],
          ['로그인을 고쳤다', 'off', true, null],
          ['테스트가 남음', 'off', false, 'done'],
        ],
      );
      target = await target.restart();
      const lines = await readLines(target, first);
      assert.deepEqual(
        lines.lines.map((l: Json) => l.text),
        ['로그인 고치기', '테스트도 돌려 줘'],
      );
      const again = new Map(
        [...ZipReader.read(await target.download())].filter(([p]) => p.startsWith('session/raw/')),
      );
      assert.deepEqual(again.get(`session/raw/${first}.jsonl`), firstFile);
    } finally {
      await target.close();
    }
  });

  test('원본 길이가 raw_bytes와 다르면 거절한다', async () => {
    const files = ArchiveFile.unzip(await source.download());
    const raw = files.find((f) => f.path === `session/raw/${first}.jsonl`);
    assert.ok(raw);
    const target = await Moida.boot('broken');
    try {
      await assert.rejects(target.restore(files.filter((f) => f !== raw)), /raw_bytes/);
      const [row] = await target.api.service(Database)
        .sql`SELECT count(*) AS n FROM session.sessions`;
      assert.equal(Number(row?.n), 0);
    } finally {
      await target.close();
    }
  });
});
