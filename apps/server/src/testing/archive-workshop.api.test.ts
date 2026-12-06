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
import { CardRenderGateway } from '../modules/workshop';
import { ApiClient, type ApiResult, type TestUser } from './api-client';
import { FreshDatabase } from './fresh-database';

// 백업의 검색 · 작업장 몫 (작업장 W5, docs/보관형식.md). 채운 Moida의 /api/archive.zip을 받아
// 새 DB의 빈 Moida에 복원하고 다시 받아 경로마다 바이트를 견준다. 파일이 바뀌거나 빠진 묶음은 거절한다.
// 카드뉴스는 진짜 서버 브라우저 없이 CardRenderGateway.render를 바꿔 낀다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

const system = new SystemActor();
const PNG = (n: number) =>
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from(`장 ${n}`),
  ]);

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

/** 새 DB와 새 파일 폴더로 뜬 Moida 하나 */
class Moida {
  private constructor(
    readonly database: FreshDatabase,
    readonly blobs: string,
    readonly api: ApiClient,
    readonly owner: TestUser,
  ) {}

  static async boot(name: string): Promise<Moida> {
    const database = await FreshDatabase.create(`moida_wfive_${name}`);
    const blobs = await mkdtemp(join(tmpdir(), 'moida-w5-'));
    const before = [process.env.MOIDA_BLOBS_DIR, process.env.DATABASE_URL];
    process.env.MOIDA_BLOBS_DIR = blobs;
    process.env.DATABASE_URL = database.url;
    const api = await ApiClient.start();
    [process.env.MOIDA_BLOBS_DIR, process.env.DATABASE_URL] = before;
    const owner = await api.signIn();
    const { version } = (await api.get('/api/space')).json() as { version: number };
    ok(
      await api.request('PUT', '/api/space', owner, {
        name: '작업장',
        siteUrl: api.baseUrl,
        version,
      }),
    );
    const render = api.service(CardRenderGateway);
    render.reachable = async () => true;
    render.render = async (_frame, slots) => slots.map((_, i) => PNG(i + 1));
    return new Moida(database, blobs, api, owner);
  }

  async close(): Promise<void> {
    await this.api.close();
    await this.database.drop();
    await rm(this.blobs, { recursive: true, force: true });
  }

  post(path: string, body: Json, status = 201): Promise<Json> {
    return this.api
      .request('POST', path, this.owner, { requestId: randomUUID(), ...body })
      .then((r) => ok(r, status));
  }

  /** 백업 내려받기: 머리의 길이와 바이트가 맞는지까지 */
  async download(): Promise<Buffer> {
    const res = await fetch(`${this.api.baseUrl}/api/archive.zip`, {
      headers: { cookie: this.owner.header },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'private, no-store');
    const body = Buffer.from(await res.arrayBuffer());
    assert.equal(Number(res.headers.get('content-length')), body.length);
    return body;
  }

  async restore(files: readonly ArchiveFile[]) {
    const [space] = await this.api.service(Database).sql`SELECT id FROM account.spaces`;
    return this.api.service(ArchiveRestoreService).apply(system, String(space?.id), files);
  }
}

/** 검색 · 작업장을 채운다: 모든 버전 · 카드뉴스 · 파일 · 기억 · 템플릿 · 댓글 · 핀 댓글 */
async function fill(m: Moida): Promise<void> {
  const topic = await m.post('/api/search/topics', { category: '축제' });
  assert.ok(topic.id);
  const old = (
    await m.post('/api/cards', {
      kind: 'event',
      category: '축제',
      title: '옛 축제',
      line: '한 줄',
      url: 'https://example.org/old',
      sourceName: '시험',
    })
  ).card;
  const card = (
    await m.post('/api/cards', {
      kind: 'event',
      category: '축제',
      title: '새 축제',
      line: '바뀐 줄',
      url: 'https://example.org/new',
      sourceName: '시험',
      replaces: old.id,
    })
  ).card;
  await m.post('/api/search/rules', {
    kind: 'relate',
    term: '축제',
    value: { categories: ['교통'] },
  });
  await m.post('/api/search/weights', { values: { title: 5 } });
  await m.post('/api/search/goldens', { q: '축제', must: [card.id], mustNot: [] });

  const room = await m.post('/api/rooms', { kind: 'design', name: '봄 특집' });
  await m.post(`/api/rooms/${room.id}/brief`, { section: 'decision', body: '사진은 세로로' });
  const template = await m.post('/api/templates', {
    kind: 'card',
    name: '카드',
    html: '<h1 data-slot="title">제목</h1>',
    width: 1080,
    height: 1350,
  });
  ok(
    await m.api.request('PUT', `/api/rooms/${room.id}/templates`, m.owner, {
      templateIds: [template.id],
    }),
  );
  const post = await m.post(`/api/rooms/${room.id}/posts`, { title: '첫 글', body: '# 하나' });
  const second = await m.post(`/api/room-items/${post.id}/versions`, {
    version: post.version,
    body: '# 둘',
  });
  await m.post(`/api/rooms/${room.id}/cards`, {
    title: '카드뉴스',
    templateId: template.id,
    cards: [{ slots: { title: '하나' } }, { slots: { title: '둘' } }],
  });
  const file = await fetch(`${m.api.baseUrl}/api/rooms/${room.id}/files?name=memo.txt`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', cookie: m.owner.header },
    body: Buffer.from('메모'),
  });
  assert.equal(file.status, 201, await file.clone().text());
  await m.post(`/api/rooms/${room.id}/comments`, { body: '작업 전체에' });
  const versions = (second.versions ?? []) as Json[];
  const pinned = versions.find((v) => v.n === 1) ?? versions[0];
  await m.post(`/api/rooms/${room.id}/comments`, { body: '첫 버전에', itemVersionId: pinned?.id });
  // 넘김 (H): 같은 프로젝트 규칙은 Handoff가 보고, 백업은 줄 그대로 (작업의 프로젝트는 비운다)
  const next = await m.post('/api/rooms', { kind: 'design', name: '다음 작업' });
  await m.api.service(Database).sql`
    INSERT INTO workshop.handoffs (space_id, from_room_id, to_room_id, item_version_id, note, by_kind, by_id, request_id)
    SELECT space_id, ${room.id}, ${next.id}, ${String(pinned?.id)}, '이어서', 'agent', platform.uuid_v7(), 'archive-test'
    FROM workshop.rooms WHERE id = ${room.id}`;
}

/** 받은 zip의 검색 · 작업장 경로와 바이트 */
function partOf(zip: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  for (const [path, body] of ZipReader.read(zip))
    if (/^(search|workshop)\//.test(path)) out.set(path, body.toString('base64'));
  return out;
}

let source: Moida;
let exported: Buffer;

before(async () => {
  source = await Moida.boot('source');
  await fill(source);
  exported = await source.download();
});
after(async () => {
  await source.close();
});

describe('백업의 검색 · 작업장 (W5)', () => {
  test('내려받기 → 빈 Moida에 복원 → 다시 받으면 같은 바이트', async () => {
    const files = partOf(exported);
    for (const name of ['topics', 'feeds', 'cards', 'rules', 'weights', 'goldens'])
      assert.ok(files.has(`search/${name}.json`), name);
    const versions = JSON.parse(
      Buffer.from(String(files.get('workshop/item_versions.json')), 'base64').toString(),
    );
    assert.equal(versions.length, 4, '글 두 버전 · 카드뉴스 · 파일');
    const comments = JSON.parse(
      Buffer.from(String(files.get('workshop/comments.json')), 'base64').toString(),
    );
    assert.equal(comments.length, 2);
    assert.ok(comments.some((c: Json) => c.item_version_id));
    const handoffs = JSON.parse(
      Buffer.from(String(files.get('workshop/handoffs.json')), 'base64').toString(),
    );
    assert.deepEqual(
      handoffs.map((h: Json) => [h.note, h.by_kind, h.by_id]),
      [['이어서', 'agent', null]],
    );
    const blobs = [...files.keys()].filter((p) => p.startsWith('workshop/files/'));
    assert.equal(blobs.length, 3, '카드뉴스 두 장 · 메모');

    const target = await Moida.boot('target');
    try {
      const report = await target.restore(ArchiveFile.unzip(exported));
      assert.ok(
        report.notes.some((n) => /회원을 다시 초대/.test(n)),
        report.notes.join(),
      );
      const again = partOf(await target.download());
      assert.deepEqual([...again.keys()].sort(), [...files.keys()].sort());
      for (const [path, body] of files) assert.equal(again.get(path), body, path);
      const page = await fetch(`${target.api.baseUrl}/api/rooms`, {
        headers: { cookie: target.owner.header },
      });
      assert.equal(page.status, 200);
    } finally {
      await target.close();
    }
  });

  test('파일이 바뀌거나 빠지면 거절하고 아무것도 남기지 않는다', async () => {
    const files = ArchiveFile.unzip(exported);
    const blob = files.find((f) => f.path.startsWith('workshop/files/'));
    assert.ok(blob);
    const target = await Moida.boot('broken');
    try {
      const tampered = files.map((f) =>
        f === blob ? ArchiveFile.bytes(f.path, Buffer.from('다른 내용')) : f,
      );
      await assert.rejects(target.restore(tampered), /해시|sha256|내용/);
      const missing = files.filter((f) => f !== blob);
      await assert.rejects(target.restore(missing), /없|빠/);
      const [row] = await target.api.service(Database).sql`
        SELECT (SELECT count(*) FROM workshop.rooms) + (SELECT count(*) FROM search.cards) AS n`;
      assert.equal(Number(row?.n), 0);
    } finally {
      await target.close();
    }
  });
});
