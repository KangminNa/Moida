import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import {
  ArchiveFile,
  ArchiveQuery,
  type ArchiveReport,
  ArchiveRestoreService,
  Database,
  SystemActor,
  VisitorActor,
  ZipFile,
} from '../modules/platform';
import { ApiClient, type ApiResult, type TestUser } from './api-client';
import { FreshDatabase } from './fresh-database';

// 복원 (docs/보관형식.md). 진짜 데이터로 채운 Moida을 내보내고, 새 DB의 빈 Moida에 들여와 다시 내보내 바이트까지 비교한다.
// 테스트 전용 DB는 다른 테스트의 데이터로 차 있어서, 파일 하나가 쓰는 Moida마다 새 DB를 만든다.
// 보관 형식의 내용은 작업장 몫뿐이다 (세션 · wiki · 원문 · 선은 2026-12-09에 vault와 함께 지웠다).
// 작업장 몫의 자세한 것(카드뉴스 · 파일 · 넘김)은 archive-workshop.api.test.ts가 본다

type Json = Record<string, unknown>;

const system = new SystemActor();

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

/** 새 DB와 새 사진 폴더로 뜬 Moida 하나 (설치까지 끝남) */
class Moida {
  private constructor(
    readonly database: FreshDatabase,
    readonly blobs: string,
    readonly api: ApiClient,
    readonly owner: TestUser,
  ) {}

  static async boot(name: string): Promise<Moida> {
    const database = await FreshDatabase.create(`moida_restore_${name}`);
    const blobs = await mkdtemp(join(tmpdir(), 'moida-restore-'));
    const before = process.env.MOIDA_BLOBS_DIR;
    process.env.MOIDA_BLOBS_DIR = blobs;
    const previous = process.env.DATABASE_URL;
    process.env.DATABASE_URL = database.url;
    const api = await ApiClient.start();
    process.env.DATABASE_URL = previous;
    process.env.MOIDA_BLOBS_DIR = before;
    const owner = await api.signIn();
    const { version } = (await api.get('/api/space')).json() as { version: number };
    ok(
      await api.request('PUT', '/api/space', owner, {
        name: '돌무더기',
        siteUrl: api.baseUrl,
        version,
      }),
    );
    return new Moida(database, blobs, api, owner);
  }

  async close(): Promise<void> {
    await this.api.close();
    await this.database.drop();
    await rm(this.blobs, { recursive: true, force: true });
  }

  get sql() {
    return this.api.service(Database).sql;
  }

  get restores(): ArchiveRestoreService {
    return this.api.service(ArchiveRestoreService);
  }

  get spaceId(): Promise<string> {
    return this.sql`SELECT id FROM account.spaces`.then(([row]) => String(row?.id));
  }

  files(): Promise<readonly ArchiveFile[]> {
    return this.api.service(ArchiveQuery).files(system);
  }

  async restore(files: readonly ArchiveFile[]): Promise<ArchiveReport> {
    return this.restores.apply(system, await this.spaceId, files);
  }

  /** 복원이 쓰는 표의 행 수. 실패한 뒤 아무것도 남지 않았는지 볼 때 */
  async rows(): Promise<number> {
    const [row] = await this.sql`
      SELECT (SELECT count(*) FROM workshop.rooms) + (SELECT count(*) FROM workshop.brief_lines)
           + (SELECT count(*) FROM workshop.items) + (SELECT count(*) FROM workshop.item_versions)
           + (SELECT count(*) FROM workshop.comments) AS n`;
    return Number(row?.n);
  }

  post(path: string, body: Json, status = 201): Promise<Json> {
    return this.api
      .request('POST', path, this.owner, { requestId: randomUUID(), ...body })
      .then((r) => ok(r, status));
  }
}

/** 원본에서 기억해 둘 것 */
class Seed {
  room = '';
  post = '';
}

const seed = new Seed();

/** 작업 둘, 기억 줄, 두 버전의 글, 댓글을 진짜 길로 채운다 */
async function fill(c: Moida): Promise<void> {
  const room = await c.post('/api/rooms', { kind: 'design', name: '봄 "특집"' });
  seed.room = String(room.id);
  await c.post('/api/rooms', { kind: 'design', name: '빈 작업' });
  await c.post(`/api/rooms/${room.id}/brief`, { section: 'decision', body: '여러 줄\n기준' });
  const post = await c.post(`/api/rooms/${room.id}/posts`, {
    title: '첫 글',
    body: '# 하나\n\n😀',
  });
  seed.post = String(post.id);
  await c.post(`/api/room-items/${post.id}/versions`, { version: post.version, body: '# 둘' });
  await c.post(`/api/rooms/${room.id}/comments`, { body: '작업 전체에' });
}

const zipOf = (files: readonly ArchiveFile[]): Buffer => {
  const zip = new ZipFile();
  for (const file of files) zip.add(file.path, file.body);
  return zip.toBuffer();
};

const swap = (
  files: readonly ArchiveFile[],
  path: string,
  change: (text: string) => string,
): readonly ArchiveFile[] =>
  files.map((f) => (f.path === path ? ArchiveFile.text(f.path, change(f.asText())) : f));

function assertSameFiles(actual: readonly ArchiveFile[], wanted: readonly ArchiveFile[]): void {
  assert.deepEqual(
    actual.map((f) => f.path),
    wanted.map((f) => f.path),
  );
  const expected = new Map(wanted.map((f) => [f.path, f]));
  for (const file of actual)
    assert.equal(file.asText(), expected.get(file.path)?.asText(), file.path);
  for (const file of actual) assert.ok(file.body.equals(expected.get(file.path)?.body as Buffer));
}

const COUNTS = [
  ['작업', 2],
  ['기억 줄', 1],
  ['결과물', 1],
  ['결과물 버전', 2],
  ['댓글', 1],
];

let source: Moida;
let target: Moida;
let exported: readonly ArchiveFile[];
const opened: Moida[] = [];

const boot = async (name: string): Promise<Moida> => {
  const moida = await Moida.boot(name);
  opened.push(moida);
  return moida;
};

before(async () => {
  source = await Moida.boot('source');
  target = await Moida.boot('target');
  await fill(source);
  exported = await source.files();
});

after(async () => {
  for (const moida of [source, target, ...opened]) await moida?.close();
});

describe('복원하기 전: 실패하면 아무것도 쓰지 않는다', () => {
  const refuses = async (files: readonly ArchiveFile[], message: RegExp): Promise<void> => {
    await assert.rejects(target.restores.preview(system, files), message);
    await assert.rejects(target.restore(files), message);
    assert.equal(await target.rows(), 0);
  };

  test('미리 보기는 개수만 보여 주고 아무것도 쓰지 않는다', async () => {
    const report = await target.restores.preview(system, exported);
    assert.deepEqual([...report.counts], COUNTS);
    assert.match(
      report.summary,
      /작업 2개 · 기억 줄 1개 · 결과물 1개 · 결과물 버전 2개 · 댓글 1개/,
    );
    assert.equal(await target.rows(), 0);
    const [row] = await target.sql`SELECT count(*)::int AS n FROM platform.blobs`;
    assert.equal(row?.n, 0);
  });

  test('옛 이름의 맨 위 파일(cairn.json, 2026-11-28 이름 바꾸기 전의 백업)도 같은 개수로 읽는다', async () => {
    const old = exported.map((f) =>
      f.path === 'moida.json' ? ArchiveFile.text('cairn.json', f.asText()) : f,
    );
    assert.ok(!old.some((f) => f.path === 'moida.json'));
    const report = await target.restores.preview(system, old);
    assert.deepEqual([...report.counts], COUNTS);
    assert.equal(await target.rows(), 0);
  });

  test('moida.json이 없거나 형식이 틀리면 멈춘다', async () => {
    await refuses(
      exported.filter((f) => f.path !== 'moida.json'),
      /moida\.json이 없어요/,
    );
    await refuses(
      swap(exported, 'moida.json', () => '깨진 내용'),
      /moida\.json을 읽을 수 없어요/,
    );
    await refuses(
      swap(exported, 'moida.json', () => '{"format":"하나"}'),
      /format이 틀렸어요/,
    );
  });

  test('더 새로운 형식은 멈춘다', async () => {
    await refuses(
      swap(exported, 'moida.json', () => '{"format":2,"generator":"moida"}'),
      /더 새로운 형식이에요 \(형식 2, 이 Moida는 1까지\)/,
    );
  });

  test('깨진 내용은 어느 파일인지 알려 주고 멈춘다', async () => {
    await refuses(
      swap(exported, 'workshop/rooms.json', () => '[{"id":'),
      /workshop\/rooms\.json: JSON으로 읽을 수 없어요/,
    );
    await refuses(
      swap(exported, 'workshop/rooms.json', () => '{}'),
      /workshop\/rooms\.json: 줄의 목록이 아니에요/,
    );
    await refuses(
      [...exported, ArchiveFile.text('workshop/모르는.txt', '?')],
      /모르는 보관 파일이에요: workshop\/모르는\.txt/,
    );
    await refuses(
      [...exported, ArchiveFile.text('workshop/rooms.json', '[]')],
      /같은 경로가 두 번/,
    );
    await refuses(
      swap(exported, 'workshop/rooms.json', (t) => {
        const rooms = JSON.parse(t) as Json[];
        return JSON.stringify(rooms.filter((r) => r.id !== seed.room));
      }),
      /묶음에 없는 room_id/,
    );
  });

  test('들여올 내용이 없으면 멈춘다', async () => {
    await refuses(
      exported.filter((f) => f.path === 'moida.json'),
      /들여올 내용이 없어요/,
    );
  });

  test('쓰다가 실패하면 트랜잭션이 되돌아가 비어 있는 채로 남는다', async () => {
    // 댓글은 작업 · 결과물보다 나중에 넣는다: 앞에 넣은 줄까지 함께 되돌아가야 한다
    const broken = swap(exported, 'workshop/comments.json', (t) =>
      JSON.stringify((JSON.parse(t) as Json[]).map((c) => ({ ...c, 없는_칸: 1 }))),
    );
    await target.restores.preview(system, broken);
    await assert.rejects(target.restore(broken), /넣을 수 없는 칸이에요: 없는_칸/);
    assert.equal(await target.rows(), 0);
  });

  test('주인과 서버 자신만 복원한다', async () => {
    await assert.rejects(target.restores.preview(new VisitorActor(), exported), /관리자만/);
    await assert.rejects(target.restores.apply(system, null, exported), /설치를 마친 뒤에/);
    await assert.rejects(target.restores.apply(system, 'local', exported), /설치를 마친 뒤에/);
    assert.equal(await target.rows(), 0);
  });
});

describe('왕복: 내보내기 → 빈 Moida에 복원 → 다시 내보내기', () => {
  let report: ArchiveReport;
  let again: readonly ArchiveFile[];

  before(async () => {
    report = await target.restore(ArchiveFile.unzip(zipOf(exported)));
    again = await target.files();
  });

  test('파일 목록과 내용이 바이트까지 같다', () => {
    assertSameFiles(again, exported);
    assert.ok(zipOf(again).equals(zipOf(exported)), 'zip도 같다');
  });

  test('보관 형식에는 맨 위 파일과 작업장 · 파일 몫만 있다', () => {
    assert.equal(
      exported.some((f) => !/^(workshop|drive)\//.test(f.path) && f.path !== 'moida.json'),
      false,
      '세션 · wiki(2026-12-09) · 앱 · 페이지(2026-12-05) · 검색(2026-12-06)은 보관 형식에 없다',
    );
  });

  test('결과를 알린다', () => {
    assert.deepEqual([...report.counts], COUNTS);
    assert.ok(
      report.notes.some((n) => /회원을 다시 초대/.test(n)),
      report.notes.join(),
    );
  });

  test('id와 내용이 그대로다', async () => {
    const items = (c: Moida) => c.sql`
      SELECT v.item_id, v.n, v.body FROM workshop.item_versions v ORDER BY v.item_id, v.n`;
    const restored = [...(await items(target))];
    assert.deepEqual(restored, [...(await items(source))]);
    assert.ok(restored.every((v) => v.item_id === seed.post));
  });

  test('이벤트는 하나도 남지 않는다', async () => {
    const [events] = await target.sql`
      SELECT count(*)::int AS n FROM platform.outbox WHERE topic LIKE 'workshop.%'`;
    assert.equal(events?.n, 0);
  });

  test('방문자는 복원한 작업을 보지 못하고 주인은 본다', async () => {
    const { api, owner } = target;
    assert.notEqual((await api.get(`/api/rooms/${seed.room}`)).status, 200);
    assert.equal((await api.get(`/api/rooms/${seed.room}`, owner)).status, 200);
  });

  test('비어 있지 않으면 거절한다 (미리 보기도)', async () => {
    const before = await target.rows();
    await assert.rejects(
      target.restores.preview(system, exported),
      /빈 Moida에만 복원할 수 있어요. 지금 작업 2개 · 기억 줄 1개 · 결과물 1개 · 결과물 버전 2개 · 댓글 1개가 있어요/,
    );
    await assert.rejects(target.restore(exported), /빈 Moida에만/);
    assert.equal(await target.rows(), before);
  });

  test('복원한 뒤에 고칠 수 있다: 결과물에 새 버전이 쌓인다', async () => {
    const { api, owner } = target;
    const item = ok(await api.get(`/api/room-items/${seed.post}`, owner));
    await target.post(`/api/room-items/${seed.post}/versions`, {
      version: item.version,
      body: '# 셋',
    });
    const [count] = await target.sql`
      SELECT count(*)::int AS n FROM workshop.item_versions WHERE item_id = ${seed.post}`;
    assert.equal(count?.n, 3);
  });
});

describe('두 복원이 겹치면', () => {
  test('하나만 들어가고 다른 하나는 비어 있지 않아 거절된다', async () => {
    const moida = await boot('race');
    const results = await Promise.allSettled([moida.restore(exported), moida.restore(exported)]);
    assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    const failed = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    assert.match(failed.reason.message, /빈 Moida에만/);
    assertSameFiles(await moida.files(), exported);
  });
});

describe('moida-admin restore (표준 입력의 zip)', () => {
  const admin = (moida: Moida, args: readonly string[], input: Buffer) =>
    spawnSync('node', ['-r', '@swc-node/register', 'src/main.cli.ts', 'restore', ...args], {
      input,
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
      env: { ...process.env, DATABASE_URL: moida.database.url, MOIDA_BLOBS_DIR: moida.blobs },
    });

  test('기본은 미리 보기, --apply로 들여오고, 깨진 zip은 짧게 알린다', async () => {
    const moida = await boot('cli');
    const zip = zipOf(exported);
    const preview = admin(moida, [], zip);
    assert.equal(preview.status, 0, preview.stderr);
    assert.match(preview.stdout, /들어올 내용: 작업 2개 · .*댓글 1개$/m);
    assert.match(preview.stdout, /--apply/);
    assert.equal(await moida.rows(), 0);

    const broken = admin(moida, ['--apply'], Buffer.from('zip이 아님'));
    assert.equal(broken.status, 1);
    assert.match(broken.stderr, /zip 파일이 아니에요/);
    assert.equal(await moida.rows(), 0);

    const unknown = admin(moida, ['--force'], zip);
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /모르는 옵션/);

    const applied = admin(moida, ['--apply'], zip);
    assert.equal(applied.status, 0, applied.stderr);
    assert.match(applied.stdout, /✔ 복원했어요: /);
    assert.match(applied.stdout, /기기는 다시 연결해 주세요/);
    assertSameFiles(await moida.files(), exported);

    const twice = admin(moida, ['--apply'], zip);
    assert.equal(twice.status, 1);
    assert.match(twice.stderr, /빈 Moida에만/);
  });
});
