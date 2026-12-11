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

// 백업의 파일 몫 (파일 D1, docs/보관형식.md). 채운 Moida의 /api/archive.zip을 받아 새 DB의 빈 Moida에 복원하고
// 다시 받아 drive 경로마다 바이트를 견준다. 휴지통 것 · 모든 버전도 싣고, 프로젝트 id는 비운다. 파일이 빠진 묶음은 거절한다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

const system = new SystemActor();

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
    const database = await FreshDatabase.create(`moida_drive_${name}`);
    const blobs = await mkdtemp(join(tmpdir(), 'moida-drive-'));
    const before = [process.env.MOIDA_BLOBS_DIR, process.env.DATABASE_URL];
    process.env.MOIDA_BLOBS_DIR = blobs;
    process.env.DATABASE_URL = database.url;
    const api = await ApiClient.start();
    [process.env.MOIDA_BLOBS_DIR, process.env.DATABASE_URL] = before;
    const owner = await api.signIn();
    return new Moida(database, blobs, api, owner);
  }

  async close(): Promise<void> {
    await this.api.close();
    await this.database.drop();
    await rm(this.blobs, { recursive: true, force: true });
  }

  async upload(path: string, body: string): Promise<Json> {
    const res = await fetch(`${this.api.baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', cookie: this.owner.header },
      body: Buffer.from(body),
    });
    assert.equal(res.status, 201, await res.clone().text());
    return (await res.json()) as Json;
  }

  async download(): Promise<Buffer> {
    const res = await fetch(`${this.api.baseUrl}/api/archive.zip`, {
      headers: { cookie: this.owner.header },
    });
    assert.equal(res.status, 200);
    return Buffer.from(await res.arrayBuffer());
  }

  async restore(files: readonly ArchiveFile[]) {
    const [space] = await this.api.service(Database).sql`SELECT id FROM account.spaces`;
    return this.api.service(ArchiveRestoreService).apply(system, String(space?.id), files);
  }
}

/** 폴더 둘(하나는 프로젝트 폴더) · 버전 둘인 파일 · 휴지통 파일 */
async function fill(m: Moida): Promise<void> {
  const folder = (body: Json) =>
    m.api
      .request('POST', '/api/drive/folders', m.owner, { requestId: randomUUID(), ...body })
      .then((r) => ok(r, 201));
  const top = await folder({ name: '자료', projectId: randomUUID() });
  const inner = await folder({ name: '안쪽', parentId: top.id });
  const file = await m.upload(
    `/api/drive/files?name=memo.txt&requestId=${randomUUID()}&folderId=${inner.id}`,
    '첫 버전',
  );
  await m.upload(`/api/drive/files/${file.id}/revisions?version=${file.version}`, '둘째 버전');
  const gone = await m.upload(`/api/drive/files?name=gone.txt&requestId=${randomUUID()}`, '버림');
  ok(
    await m.api.request('POST', `/api/drive/files/${gone.id}/trash`, m.owner, {
      version: gone.version,
    }),
  );
}

/** 받은 zip의 drive 경로와 바이트 */
function partOf(zip: Buffer): Map<string, string> {
  const out = new Map<string, string>();
  for (const [path, body] of ZipReader.read(zip))
    if (/^drive\//.test(path)) out.set(path, body.toString('base64'));
  return out;
}

const rowsOf = (files: Map<string, string>, name: string): Json[] =>
  JSON.parse(Buffer.from(String(files.get(`drive/${name}.json`)), 'base64').toString());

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

describe('백업의 파일 (D1)', () => {
  test('내려받기 → 빈 Moida에 복원 → 다시 받으면 같은 바이트', async () => {
    const files = partOf(exported);
    assert.equal(rowsOf(files, 'folders').length, 2);
    assert.ok(rowsOf(files, 'folders').every((f) => f.project_id === null));
    assert.equal(rowsOf(files, 'files').length, 2, '휴지통 것도');
    assert.equal(rowsOf(files, 'file_revisions').length, 3);
    assert.equal([...files.keys()].filter((p) => p.startsWith('drive/files/')).length, 3);

    const target = await Moida.boot('target');
    try {
      await target.restore(ArchiveFile.unzip(exported));
      const again = partOf(await target.download());
      assert.deepEqual([...again.keys()].sort(), [...files.keys()].sort());
      for (const [path, body] of files) assert.equal(again.get(path), body, path);
      const memo = rowsOf(files, 'files').find((f) => f.name === 'memo.txt');
      const old = await fetch(`${target.api.baseUrl}/api/drive/files/${memo?.id}/content?rev=1`, {
        headers: { cookie: target.owner.header },
      });
      assert.equal(await old.text(), '첫 버전');
    } finally {
      await target.close();
    }
  });

  test('버전이 가리키는 파일이 빠지면 거절하고 아무것도 남기지 않는다', async () => {
    const files = ArchiveFile.unzip(exported);
    const blob = files.find((f) => f.path.startsWith('drive/files/'));
    assert.ok(blob);
    const target = await Moida.boot('broken');
    try {
      await assert.rejects(target.restore(files.filter((f) => f !== blob)), /없/);
      const [row] = await target.api.service(Database).sql`SELECT count(*) AS n FROM drive.files`;
      assert.equal(Number(row?.n), 0);
    } finally {
      await target.close();
    }
  });
});
