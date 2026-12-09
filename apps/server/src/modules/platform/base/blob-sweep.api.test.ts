import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { ApiClient } from '../../../testing/api-client';
import { SystemActor } from './actor';
import { BlobStore } from './blob-store';
import { Database } from './database';

// 쓰지 않는 파일 지우기 (BlobStore.sweep): 서버를 띄워 모듈이 모두 등록한 상태로 본다.
// 모듈은 파일을 값으로만 가리켜 DB가 지켜 주지 않는다. 등록을 빠뜨린 칸이 있으면 그 칸의 파일이 지워지므로 여기서 막는다.

const DAY = 24 * 60 * 60 * 1000;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

let api: ApiClient;
let dir: string;
let store: BlobStore;
let db: Database;

/** 이 파일을 8일 전에 저장한 것으로 */
const age = (hash: string) =>
  db.sql`UPDATE platform.blobs SET created_at = now() - interval '8 days' WHERE hash = ${hash}`;
const sweep = () => store.sweep(new SystemActor(), new Date(Date.now() - 7 * DAY));
const onDisk = async (hash: string) => (await readdir(dir)).includes(hash);

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'moida-sweep-test-'));
  process.env.MOIDA_BLOBS_DIR = dir;
  api = await ApiClient.start();
  await api.signIn();
  store = api.service(BlobStore);
  db = api.service(Database);
});

after(async () => {
  await api.close();
  await rm(dir, { recursive: true, force: true });
});

describe('쓰지 않는 파일 지우기', () => {
  test('DB에서 파일을 가리키는 칸(*blob_hash)은 모두 등록돼 있다', async () => {
    const rows = await db.sql`
      SELECT table_schema || '.' || table_name || '.' || column_name AS name
        FROM information_schema.columns
       WHERE column_name LIKE '%blob_hash' AND table_schema NOT IN ('pg_catalog', 'information_schema')
       ORDER BY 1`;
    assert.deepEqual(
      rows.map((row) => String(row.name)).sort(),
      [...store.usedColumns].sort(),
      '새 칸은 그 모듈의 onModuleInit에서 BlobStore.registerUse로 등록한다',
    );
  });

  test('아무도 가리키지 않는 오래된 파일만 지운다. 모듈이 쓰는 파일과 새 파일은 남는다', async () => {
    const photo = (await store.save(Buffer.concat([PNG, randomBytes(32)]), 'image/png')).hash;
    // 모듈 하나가 이 그림을 쓴다고 답하는 것처럼 (시험용 칸, 첫 시험 뒤에 등록한다)
    store.registerUse(['test.kept.blob_hash'], async (_actor, hashes) =>
      hashes.filter((hash) => hash === photo),
    );

    const orphan = (await store.save(randomBytes(64), 'application/octet-stream')).hash;
    const fresh = (await store.save(randomBytes(64), 'application/octet-stream')).hash;
    await age(photo);
    await age(orphan);

    assert.ok((await sweep()) >= 1);
    assert.equal(await store.find(orphan), null);
    assert.equal(await onDisk(orphan), false);
    assert.notEqual(await store.find(photo), null, '모듈이 쓰는 그림');
    assert.equal(await onDisk(photo), true);
    assert.notEqual(await store.find(fresh), null, '7일이 안 된 파일');
  });

  test('오래된 파일도 다시 저장하면 기다림이 처음부터다', async () => {
    const bytes = randomBytes(64);
    const hash = (await store.save(bytes, 'application/octet-stream')).hash;
    await age(hash);
    await store.save(bytes, 'application/octet-stream');
    await sweep();
    assert.notEqual(await store.find(hash), null);
    assert.equal(await onDisk(hash), true);
  });
});
