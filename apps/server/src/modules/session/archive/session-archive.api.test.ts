import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { FreshDatabase } from '../../../testing/fresh-database';
import { Database, SystemActor } from '../../platform';
import { SessionResealService } from '../push/session-reseal.service';

// 세션 화면 · 다시 잠그기 (S1f, docs/세션.md 8장). 백업 왕복은 testing/archive-session.api.test.ts.
// 주인: api/sessions 목록(30개씩 · 거르기 · 다음 쪽) · 하나 · 줄. 방문자 · write 기기는 403.
// 원본 조각은 blob_hash만 바뀔 수 있다 (트리거)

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
    const before = [process.env.MOIDA_BLOBS_DIR, process.env.DATABASE_URL];
    process.env.MOIDA_BLOBS_DIR = blobs;
    process.env.DATABASE_URL = database.url;
    const api = await ApiClient.start();
    [process.env.MOIDA_BLOBS_DIR, process.env.DATABASE_URL] = before;
    const owner = await api.signIn();
    await api.useSiteUrl(owner);
    return new Moida(database, blobs, api, owner);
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

describe('세션 화면 API (S1f)', () => {
  test('주인만: 방문자 · write 기기는 403', async () => {
    assert.equal((await source.api.get('/api/sessions')).status, 403);
    const writer = await source.api.writeDevice(source.owner, '쓰기 기기');
    const res = await fetch(`${source.api.baseUrl}/api/sessions`, {
      headers: { authorization: `Bearer ${writer}` },
    });
    assert.equal(res.status, 403);
  });

  test('목록 · 찾기 · 거르기 · 다음 쪽', async () => {
    const all = ok(await source.api.get('/api/sessions', source.owner));
    assert.equal(all.sessions.length, 2);
    assert.equal(all.next, null);
    assert.ok(all.sessions[0].deviceId);
    const found = ok(await source.api.get('/api/sessions?q=로그인', source.owner));
    assert.deepEqual(
      found.sessions.map((s: Json) => s.id),
      [first],
    );
    assert.equal(found.sessions[0].hits.length, 1);
    const codex = ok(await source.api.get('/api/sessions?tool=codex', source.owner));
    assert.equal(codex.sessions.length, 0);
    const none = ok(await source.api.get(`/api/sessions?device=${randomUUID()}`, source.owner));
    assert.equal(none.sessions.length, 0);
    assert.equal((await source.api.get('/api/sessions?tool=vim', source.owner)).status, 400);
    assert.equal((await source.api.get('/api/sessions?cursor=bad', source.owner)).status, 400);
  });

  test('하나 · 줄 · 이어 읽기 자리', async () => {
    const one = ok(await source.api.get(`/api/sessions/${first}`, source.owner));
    assert.equal(one.session.id, first);
    assert.equal(one.session.card.firstAsk, '로그인 고치기');
    const lines = ok(await source.api.get(`/api/sessions/${first}/lines?from_seq=1`, source.owner));
    assert.deepEqual(
      lines.lines.map((l: Json) => l.text),
      ['로그인 고치기', '테스트도 돌려 줘'],
    );
    assert.equal(lines.nextSeq, null);
    const resume = ok(
      await source.api.get(`/api/sessions/${first}/lines?from=resume`, source.owner),
    );
    assert.equal(resume.lines[0].seq, 1);
    assert.equal((await source.api.get(`/api/sessions/${first}/lines`, source.owner)).status, 400);
    assert.equal((await source.api.get(`/api/sessions/${randomUUID()}`, source.owner)).status, 404);
  });

  test('원본 조각은 blob_hash만 바꿀 수 있고, 지금 키면 다시 잠글 것이 없다', async () => {
    const db = source.api.service(Database);
    await assert.rejects(
      db.sql`UPDATE session.raw_chunks SET from_byte = from_byte + 1 WHERE session_id = ${first}`,
      /append-only/,
    );
    await assert.rejects(
      db.sql`DELETE FROM session.raw_chunks WHERE session_id = ${first}`,
      /append-only/,
    );
    assert.equal(await source.api.service(SessionResealService).resealRaw(system), 0);
  });
});
