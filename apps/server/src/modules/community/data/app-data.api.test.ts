import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { CommunitySite } from '../../../testing/community-site';
import { Database, DomainEvent, Outbox, OutboxWorker, ZipReader } from '../../platform';

// 앱 데이터 (앱 플랫폼, docs/스토어.md 12.4): 앱이 moida.json에 선언한 표가 그 앱의 스키마에 생기고, 앱 도메인에서 읽고 쓴다.
// 보는 사람별: 방문자 · 회원(쓴 회원 / 다른 회원) · 관리자. 규칙(anyone · member · owner · admin)은 DB의 행 수준 보안이 거른다

type Json = Record<string, unknown>;

let api: ApiClient;
let owner: TestUser;
let site: CommunitySite;
let ann: TestUser;
let bob: TestUser;
const mark = randomUUID().slice(0, 8);

const TABLES = {
  lessons: {
    columns: { title: 'text', level: 'int', body: 'json' },
    read: 'anyone',
    write: 'admin',
  },
  progress: {
    columns: { lesson: 'int', score: 'int', note: 'text', done: 'bool', at: 'time' },
    read: 'owner',
    write: 'owner',
  },
  scores: { columns: { name: 'text', xp: 'int' }, read: 'anyone', write: 'owner' },
  feedback: { columns: { text: 'text' }, read: 'admin', write: 'member' },
};

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

const rowsOf = (res: ApiResult) => ok(res).rows as Json[];
const admin = (path: string) => `/api/community/admin/${site.appId}${path}`;

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  site = await CommunitySite.openPage(api, owner, `data-${mark}`, {
    members: true,
    tables: TABLES,
  });
  ann = await site.member('ann_learner', '앤디');
  bob = await site.member('bob_learner', '밥이');
});
after(() => api.close());

describe('표 맞추기', () => {
  test('보이는 버전이 선언한 표가 열리고, 회원을 받는 앱이 된다', async () => {
    const { tables } = ok(await api.get(admin('/data'), owner)) as { tables: Json[] };
    assert.deepEqual(
      tables.map((t) => [t.name, t.read, t.write, t.open, t.rows]),
      [
        ['feedback', 'admin', 'member', true, 0],
        ['lessons', 'anyone', 'admin', true, 0],
        ['progress', 'owner', 'owner', true, 0],
        ['scores', 'anyone', 'owner', true, 0],
      ],
    );
    const app = ok(await api.get(`/api/apps/by-slug/data-${mark}`));
    assert.equal(app.members, true);
    // 방문자 · 회원은 관리 API에 닿지 않는다 (기본 도메인에서 403, 앱 도메인에서는 없는 주소)
    assert.equal((await api.get(admin('/data'))).status, 403);
    assert.equal((await site.at(admin('/data'), { as: ann })).status, 404);
  });

  test('회원 규칙(member · owner)의 표는 회원이 있는 앱에서만, 타입은 바꾸지 못한다', async () => {
    const other = await api.request('POST', '/api/apps', owner, {
      requestId: randomUUID(),
      kind: 'page',
      name: '회원 없는 앱',
      slug: `nomember-${mark}`,
    });
    const plain = new CommunitySite.Probe(api, String(ok(other, 201).id));
    const refused = await plain.deploy(owner, { tables: { progress: TABLES.progress } }, 422);
    assert.match(String(refused.text), /회원이 있는 앱에서만/);
    const changed = await site.deploy(
      owner,
      {
        members: true,
        tables: { ...TABLES, scores: { ...TABLES.scores, columns: { name: 'text', xp: 'text' } } },
      },
      422,
    );
    assert.match(String(changed.text), /타입은 바꿀 수 없어요: scores\.xp/);
    for (const bad of [
      { Lessons: TABLES.lessons },
      { lessons: { ...TABLES.lessons, columns: { id: 'text' } } },
      { lessons: { ...TABLES.lessons, columns: { title: 'varchar' } } },
      { lessons: { ...TABLES.lessons, write: 'anyone' } },
    ])
      await site.deploy(owner, { members: true, tables: bad }, 422);
  });
});

describe('읽기와 쓰기', () => {
  test('관리자가 넣은 줄을 누구나 읽는다: 조건 · 정렬 · 개수. 방문자는 쓰지 못한다', async () => {
    const added = ok(
      await api.request('POST', admin('/data/lessons'), owner, {
        rows: [
          { title: '인사', level: 1, body: { words: ['hello', 'hi'] } },
          { title: '식당', level: 2, body: { words: ['menu'] } },
          { title: '공항', level: 3, body: null },
        ],
      }),
      201,
    );
    assert.deepEqual(added, { table: 'lessons', added: 3 });
    const all = rowsOf(await site.at('/api/community/data/lessons?order=level.asc'));
    assert.deepEqual(
      all.map((r) => [r.title, r.level, r.mine]),
      [
        ['인사', 1, false],
        ['식당', 2, false],
        ['공항', 3, false],
      ],
    );
    assert.deepEqual(all[0]?.body, { words: ['hello', 'hi'] });
    assert.equal('owner' in (all[0] as Json), false, '쓴 회원의 id는 싣지 않는다');
    const hard = ok(
      await site.at('/api/community/data/lessons?level=gte.2&order=level.desc&limit=1'),
    );
    assert.deepEqual([(hard.rows as Json[])[0]?.title, hard.more], ['공항', true]);
    assert.equal(rowsOf(await site.at('/api/community/data/lessons?title=eq.식당')).length, 1);

    const post = { method: 'POST', body: { title: '몰래', level: 9 } };
    assert.equal((await site.at('/api/community/data/lessons', post)).status, 401);
    assert.equal(
      (await site.write(ann, 'POST', '/api/community/data/lessons', post.body)).status,
      404,
    );
    assert.equal(
      (await api.get('/api/community/data/lessons')).status,
      404,
      '기본 도메인은 없는 주소',
    );
  });

  test('owner 규칙: 자기 줄만 읽고 고치고 지운다. 남의 줄은 없는 줄과 같다', async () => {
    const mine = ok(
      await site.write(ann, 'POST', '/api/community/data/progress', {
        lesson: 1,
        score: 80,
        done: true,
        at: '2026-11-22T01:02:03.000Z',
      }),
      201,
    );
    assert.deepEqual(
      [mine.lesson, mine.score, mine.done, mine.note, mine.mine],
      [1, 80, true, null, true],
    );
    assert.equal(rowsOf(await site.at('/api/community/data/progress', { as: ann })).length, 1);
    assert.equal(rowsOf(await site.at('/api/community/data/progress', { as: bob })).length, 0);
    assert.equal(rowsOf(await site.at('/api/community/data/progress')).length, 0);

    const path = `/api/community/data/progress/${mine.id}`;
    assert.equal((await site.write(bob, 'PATCH', path, { score: 0 })).status, 404);
    assert.equal((await site.write(bob, 'DELETE', path)).status, 404);
    const edited = ok(await site.write(ann, 'PATCH', path, { score: 95, note: '다시 풀었다' }));
    assert.deepEqual([edited.score, edited.note, edited.lesson], [95, '다시 풀었다', 1]);
    assert.equal((await site.write(ann, 'DELETE', path)).status, 204);
    assert.equal(rowsOf(await site.at('/api/community/data/progress', { as: ann })).length, 0);
  });

  test('순위표: 누구나 읽는 표에 회원이 자기 줄을 쓰고, owner=eq.me로 내 줄을 찾는다', async () => {
    ok(await site.write(ann, 'POST', '/api/community/data/scores', { name: '앤', xp: 120 }), 201);
    ok(await site.write(bob, 'POST', '/api/community/data/scores', { name: '밥', xp: 300 }), 201);
    const top = rowsOf(await site.at('/api/community/data/scores?order=xp.desc&limit=10'));
    assert.deepEqual(
      top.map((r) => [r.name, r.xp]),
      [
        ['밥', 300],
        ['앤', 120],
      ],
    );
    const own = rowsOf(await site.at('/api/community/data/scores?owner=eq.me', { as: ann }));
    assert.deepEqual(
      own.map((r) => [r.name, r.mine]),
      [['앤', true]],
    );
    assert.equal(rowsOf(await site.at('/api/community/data/scores?owner=eq.me')).length, 0);
    // 남의 점수는 고치지 못한다
    const bobs = top[0] as Json;
    assert.equal(
      (await site.write(ann, 'PATCH', `/api/community/data/scores/${bobs.id}`, { xp: 1 })).status,
      404,
    );
  });

  test('member 쓰기 · admin 읽기: 회원은 보내기만 하고 관리자만 읽는다', async () => {
    ok(await site.write(ann, 'POST', '/api/community/data/feedback', { text: '재밌어요' }), 201);
    assert.equal((await site.at('/api/community/data/feedback', { as: ann })).status, 404);
    const rows = rowsOf(await api.get(admin('/data/feedback'), owner));
    assert.equal(rows[0]?.text, '재밌어요');
    assert.equal(typeof rows[0]?.owner, 'string', '관리자에게는 쓴 회원까지');
    // 관리자가 줄을 지운다
    assert.equal(
      (await api.request('DELETE', admin(`/data/feedback/${rows[0]?.id}`), owner)).status,
      204,
    );
    assert.equal(rowsOf(await api.get(admin('/data/feedback'), owner)).length, 0);
  });

  test('틀린 요청: 없는 표 404, 모르는 칸 · 틀린 타입 · 긴 글 422, 틀린 조건 400, 다른 사이트의 쓰기 403', async () => {
    const write = (body: object) => site.write(ann, 'POST', '/api/community/data/progress', body);
    assert.equal((await site.at('/api/community/data/nothing')).status, 404);
    assert.equal((await write({ nope: 1 })).status, 422);
    assert.equal((await write({ score: '높음' })).status, 422);
    assert.equal((await write({ note: 'x'.repeat(10_001) })).status, 422);
    assert.equal((await write({ owner: randomUUID() })).status, 422, '붙인 칸은 쓰지 못한다');
    assert.equal((await write({})).status, 422);
    assert.equal((await site.at('/api/community/data/lessons?level=like.1')).status, 400);
    assert.equal((await site.at('/api/community/data/lessons?nope=eq.1')).status, 400);
    assert.equal((await site.at('/api/community/data/lessons?order=body.asc')).status, 400);
    const cross = await site.at('/api/community/data/progress', {
      method: 'POST',
      as: ann,
      body: { score: 1 },
      headers: { origin: 'https://evil.example' },
    });
    assert.equal(cross.status, 403);
  });
});

describe('DB가 거른다 (행 수준 보안)', () => {
  test('회원 쪽 역할은 조건 없이 물어도 자기 줄만 보고, 다른 모듈의 표에는 권한이 없다', async () => {
    ok(
      await site.write(ann, 'POST', '/api/community/data/progress', { lesson: 2, score: 50 }),
      201,
    );
    ok(
      await site.write(bob, 'POST', '/api/community/data/progress', { lesson: 2, score: 60 }),
      201,
    );
    const db = api.service(Database);
    const schema = `app_${site.appId.replaceAll('-', '')}`;
    const seen = await db.transaction(async (tx) => {
      const [me] = await tx<{ id: string }[]>`
        SELECT m.id FROM community.members m JOIN community.accounts a ON a.id = m.account_id
        WHERE m.app_id = ${site.appId} AND a.email = ${CommunitySite.emailOf('ann_learner')}`;
      await tx`SELECT set_config('moida.member', ${me?.id ?? ''}, true)`;
      await tx.unsafe('SET LOCAL ROLE moida_app');
      const rows = await tx.unsafe(`SELECT score FROM "${schema}"."progress"`);
      const updated = await tx.unsafe(`UPDATE "${schema}"."progress" SET score = 0`);
      return [rows.map((r) => r.score), updated.count];
    });
    assert.deepEqual(seen, [[50], 1], '조건 없는 SELECT · UPDATE도 자기 줄에만 닿는다');
    await assert.rejects(
      db.transaction(async (tx) => {
        await tx.unsafe('SET LOCAL ROLE moida_app');
        await tx.unsafe('SELECT count(*) FROM community.members');
      }),
      /permission denied/,
    );
    const all = rowsOf(await api.get(admin('/data/progress?order=score.asc'), owner));
    assert.deepEqual(
      all.map((r) => r.score),
      [0, 60],
    );
  });
});

describe('버전이 바뀌면', () => {
  test('더한 칸이 열리고, 선언에서 뺀 표는 닫힌다 (줄은 남는다). 내보내기에는 선언 · SQL · 회원이 든다', async () => {
    const { scores: _dropped, ...kept } = TABLES;
    await site.deploy(owner, {
      members: true,
      tables: {
        ...kept,
        progress: { ...TABLES.progress, columns: { ...TABLES.progress.columns, streak: 'int' } },
      },
    });
    ok(
      await site.write(ann, 'POST', '/api/community/data/progress', { lesson: 3, streak: 7 }),
      201,
    );
    assert.equal((await site.at('/api/community/data/scores')).status, 404);
    const { tables } = ok(await api.get(admin('/data'), owner)) as { tables: Json[] };
    const closed = tables.find((t) => t.name === 'scores') as Json;
    assert.deepEqual([closed.open, closed.rows], [false, 2]);

    const res = await fetch(`${api.baseUrl}${admin('/export')}`, {
      headers: { cookie: owner.header ?? '' },
    });
    assert.equal(res.status, 200);
    const files = new Map(
      [...ZipReader.read(Buffer.from(await res.arrayBuffer()))].map(([name, data]) => [
        name,
        data.toString('utf8'),
      ]),
    );
    assert.deepEqual([...files.keys()].sort(), [
      'data.sql',
      'members.json',
      'schema.sql',
      'tables.json',
      'terms/privacy-v1.md',
      'terms/terms-v1.md',
    ]);
    assert.match(files.get('terms/terms-v1.md') ?? '', /^<!-- terms 버전 1 · [\s\S]*테스트 약관/);
    assert.match(files.get('schema.sql') ?? '', /CREATE TABLE "progress" \([\s\S]*"streak" bigint/);
    assert.match(
      files.get('data.sql') ?? '',
      /INSERT INTO "scores" \("id", "owner", [^)]*\) VALUES \('[0-9a-f-]{36}', '[0-9a-f-]{36}', /,
    );
    const members = (JSON.parse(files.get('members.json') ?? '{}') as { members: Json[] }).members;
    assert.deepEqual(members.map((m) => m.email).sort(), [
      CommunitySite.emailOf('ann_learner'),
      CommunitySite.emailOf('bob_learner'),
    ]);
    assert.deepEqual(
      members.map((m) => [m.terms_version, m.privacy_version, m.left_at]),
      [
        [1, 1, null],
        [1, 1, null],
      ],
      '동의한 약관 버전과 탈퇴 여부가 함께 실린다',
    );
    assert.equal((await api.get(admin('/export'))).status, 403);
  });
});

describe('앱 지우기 (2026-11-23, 함께 지우기 2026-11-27)', () => {
  const appOf = async (id: string) =>
    ((ok(await api.get('/api/apps', owner)).apps as Json[]) ?? []).find((a) => a.id === id) as
      | { version: number }
      | undefined;
  const remove = async (id: string, body: Json = {}) =>
    api.request('POST', `/api/apps/${id}/delete`, owner, {
      version: (await appOf(id))?.version,
      ...body,
    });

  test('회원이 남은 앱은 데이터와 함께 지우기로도 지우지 못한다 (409, 무엇이 남았는지)', async () => {
    for (const body of [{}, { withData: true }]) {
      const res = await remove(site.appId, body);
      assert.equal(res.status, 409, res.text);
      assert.match(res.text, /회원 2명이 남아 있어/);
    }
    assert.ok(await appOf(site.appId), '앱은 그대로');
  });

  test('앱 데이터만 남은 앱은 함께 지우기(withData)로만 지워지고, 그 앱의 표 · 스키마가 사라진다', async () => {
    const plain = await CommunitySite.openPage(api, owner, `gone-${mark}`, {
      tables: { notes: { columns: { text: 'text' }, read: 'admin', write: 'admin' } },
    });
    const path = `/api/community/admin/${plain.appId}/data/notes`;
    ok(await api.request('POST', path, owner, { rows: [{ text: '하나' }, { text: '둘' }] }), 201);

    const kept = await remove(plain.appId);
    assert.equal(kept.status, 409, kept.text);
    assert.match(kept.text, /앱 데이터 2줄이 남아 있어요\. 내보낸 뒤 데이터와 함께 삭제/);
    assert.equal((await remove(plain.appId, { withData: 'yes' })).status, 400);

    assert.equal((await remove(plain.appId, { withData: true })).status, 204);
    assert.equal(await appOf(plain.appId), undefined);
    const worker = api.service(OutboxWorker);
    while ((await worker.tick()) > 0);
    const schema = `app_${plain.appId.replaceAll('-', '')}`;
    const [left] = await api.service(Database).sql<{ schema: string | null; tables: number }[]>`
      SELECT to_regnamespace(${schema})::text AS schema,
             (SELECT count(*)::int FROM community.app_tables WHERE app_id = ${plain.appId}) AS tables`;
    assert.deepEqual(left, { schema: null, tables: 0 });
    assert.equal(await api.unprocessed('blog.app.changed'), 0);
  });
});

describe('커뮤니티 앱의 화면 자유화 (스토어 12.6)', () => {
  test('회원 글 앱도 정적 앱이고, 회원 규칙의 표 · 회원 글은 선언서(members · community)로 쓴다. 글은 회원 API 그대로다', async () => {
    const club = await CommunitySite.open(api, owner, `club-${mark}`);
    // 선언서에서 members를 빼면 회원 규칙의 표를 받지 않는다 (앱 종류로 풀어 주지 않는다, 2026-11-28)
    await club.deploy(
      owner,
      { tables: { likes: { columns: { topic: 'text' }, read: 'member', write: 'owner' } } },
      422,
    );
    const app = await club.deploy(owner, {
      members: true,
      community: true,
      tables: { likes: { columns: { topic: 'text' }, read: 'member', write: 'owner' } },
    });
    assert.equal(app.members, true);
    assert.equal(app.community, true);
    assert.deepEqual(app.tables, ['likes']);

    // 화면은 묶음의 파일 그대로 (템플릿을 채우지 않는다), 그 앱의 도메인에서는 격리를 푼다
    const screen = ok(
      await api.get(`/api/apps/site/club-${mark}/screen?path=&host=${club.host}`),
    ) as Json;
    assert.equal((screen.static as Json).file, 'index.html');
    assert.equal(screen.open, true);

    const cara = await club.member('cara_member', '카라');
    const topic = ok(
      await club.write(cara, 'POST', '/api/community/topics', {
        requestId: randomUUID(),
        title: '첫 글',
        body: '직접 그린 화면에서 쓴 글',
      }),
      201,
    );
    const liked = ok(
      await club.write(cara, 'POST', '/api/community/data/likes', { topic: String(topic.id) }),
      201,
    );
    assert.equal(liked.topic, topic.id);
    assert.equal(rowsOf(await club.at('/api/community/data/likes', { as: cara })).length, 1);
    assert.equal(rowsOf(await club.at('/api/community/data/likes')).length, 0, '회원만 읽는다');
    const listed = ok(await club.at('/api/community/topics')) as { topics: Json[] };
    assert.deepEqual(
      listed.topics.map((t) => t.title),
      ['첫 글'],
    );
  });
});

describe('공개하는 표 (publish, 2026-12-01)', () => {
  test('줄은 임시로 들어오고 방문자 · 회원은 공개한 줄만 본다. 공개는 관리자 · 승인만, 고치면 다시 임시', async () => {
    const news = await CommunitySite.openPage(api, owner, `pub-${mark}`, {
      members: true,
      tables: {
        stories: { columns: { title: 'text' }, read: 'anyone', write: 'owner', publish: true },
      },
    });
    const dana = await news.member('dana_writer', '다나');
    const pubAdmin = (path: string) => `/api/community/admin/${news.appId}${path}`;
    const { tables } = ok(await api.get(pubAdmin('/data'), owner)) as { tables: Json[] };
    assert.equal(tables[0]?.publish, true);
    // status는 Moida가 붙이는 칸이라 선언할 수 없다
    await news.deploy(
      owner,
      {
        members: true,
        tables: {
          stories: { columns: { status: 'text' }, read: 'anyone', write: 'owner', publish: true },
        },
      },
      422,
    );

    const mine = ok(
      await news.write(dana, 'POST', '/api/community/data/stories', { title: '첫 소식' }),
      201,
    );
    assert.equal(mine.status, 'draft');
    const sneaky = await news.write(dana, 'POST', '/api/community/data/stories', {
      title: '몰래 공개',
      status: 'published',
    });
    assert.equal(sneaky.status, 422, '회원은 status를 보낼 수 없다');
    assert.equal(rowsOf(await news.at('/api/community/data/stories')).length, 0, '방문자');
    assert.equal(
      rowsOf(await news.at('/api/community/data/stories', { as: dana })).length,
      0,
      '쓴 회원도 공개 전에는 못 본다',
    );

    const status = (id: unknown, value: string, who: TestUser | null = owner) =>
      api.request('PATCH', pubAdmin(`/data/stories/${id}/status`), who ?? undefined, {
        status: value,
      });
    assert.equal((await status(mine.id, 'published')).status, 204);
    assert.deepEqual(
      rowsOf(await news.at('/api/community/data/stories')).map((r) => [r.title, r.status]),
      [['첫 소식', 'published']],
    );
    assert.equal((await status(mine.id, 'live')).status, 422);
    assert.equal((await status(mine.id, 'draft', null)).status, 403, '방문자는 못 바꾼다');

    const edited = await news.write(dana, 'PATCH', `/api/community/data/stories/${mine.id}`, {
      title: '고친 소식',
    });
    assert.equal(edited.status, 200, edited.text);
    assert.equal(
      rowsOf(await news.at('/api/community/data/stories')).length,
      0,
      '고치면 다시 임시',
    );

    // 에이전트: app_rows로 임시 줄을 고르고, 결과 카드에서 승인한 공개(app.row.publish)로 보인다
    const writer = await api.writeDevice(owner, `pub-writer-${mark}`);
    const res = await api.mcp(writer, 'tools/call', {
      name: 'app_rows',
      arguments: { app_id: news.appId, table: 'stories' },
    });
    const listed = (res.json().result as { structuredContent: { rows: Json[] } }).structuredContent;
    assert.deepEqual(
      listed.rows.map((r) => [r.id, r.status]),
      [[mine.id, 'draft']],
    );
    const db = api.service(Database);
    const [table] = await db.sql`
      SELECT space_id FROM community.app_tables WHERE app_id = ${news.appId} LIMIT 1`;
    // 대상 버전은 줄의 revision: 회원이 고쳐 2가 됐고, 옛 버전(1)의 승인은 공개하지 않는다
    const [current] = await db.sql`
      SELECT revision FROM ${db.sql(`app_${news.appId.replaceAll('-', '')}`)}.stories WHERE id = ${String(mine.id)}`;
    assert.equal(current?.revision, 2, '고칠 때마다 버전이 오른다');
    const grant = (targetVersion: number) =>
      new DomainEvent('task.approval.granted', 1, String(table?.space_id), {
        approvalId: randomUUID(),
        taskId: null,
        agentId: randomUUID(),
        action: 'app.row.publish',
        targetKind: 'app_row',
        targetId: String(mine.id),
        targetVersion,
        decidedBy: randomUUID(),
        note: null,
        chatId: randomUUID(),
        payload: null,
      });
    const worker = api.service(OutboxWorker);
    await db.transaction((tx) => new Outbox(tx).publish([grant(1)]));
    while ((await worker.tick()) > 0);
    assert.equal(
      rowsOf(await news.at('/api/community/data/stories')).length,
      0,
      '본 버전 뒤에 고친 줄은 공개하지 않는다',
    );
    await db.transaction((tx) => new Outbox(tx).publish([grant(2)]));
    while ((await worker.tick()) > 0);
    assert.deepEqual(
      rowsOf(await news.at('/api/community/data/stories')).map((r) => r.title),
      ['고친 소식'],
    );
  });
});

// 블로그 → 앱 (Moida 2 S5a): 글의 판은 history, RSS는 feed, 에이전트의 임시 글은 app_row_save
describe('기록 · RSS · 에이전트의 임시 줄 (Moida 2 S5a)', () => {
  const POSTS = {
    columns: { title: 'text', summary: 'text', body: 'text', level: 'int' },
    read: 'anyone',
    write: 'admin',
    publish: true,
    history: true,
    feed: { title: 'title', summary: 'summary', path: 'post.html?id={id}' },
  };

  test('선언: feed는 공개하는 표의 text 칸으로 앱마다 하나, 표 이름에 __ · 공개하는 표의 published_at은 쓰지 못한다', async () => {
    const blog = await CommunitySite.openPage(api, owner, `feedbad-${mark}`, {
      tables: { posts: POSTS },
    });
    const bad = [
      { posts: { ...POSTS, publish: false } },
      { posts: { ...POSTS, feed: { ...POSTS.feed, title: 'level' } } },
      { posts: { ...POSTS, feed: { ...POSTS.feed, path: '/post/{id}' } } },
      { posts: { ...POSTS, feed: { ...POSTS.feed, path: 'post.html' } } },
      { posts: { ...POSTS, columns: { ...POSTS.columns, published_at: 'time' } } },
      { posts__x: { columns: { title: 'text' }, read: 'anyone', write: 'admin' } },
      { posts: POSTS, notes: { ...POSTS } },
      { posts: { ...POSTS, history: 'yes' } },
    ];
    for (const tables of bad) await blog.deploy(owner, { tables }, 422);
  });

  test('에이전트가 임시 줄을 쓰고 고친다. 공개하면 RSS에 나오고 공개한 줄은 고치지 못한다. 고치기마다 기록이 남는다', async () => {
    const blog = await CommunitySite.openPage(api, owner, `feed-${mark}`, {
      tables: {
        posts: POSTS,
        plain: { columns: { name: 'text' }, read: 'anyone', write: 'admin' },
      },
    });
    const pubAdmin = (path: string) => `/api/community/admin/${blog.appId}${path}`;
    const writer = await api.writeDevice(owner, `feed-writer-${mark}`);
    const save = async (args: Json) => {
      const res = await api.mcp(writer, 'tools/call', { name: 'app_row_save', arguments: args });
      assert.ok(res.json().result, res.text);
      const result = res.json().result as {
        isError?: boolean;
        structuredContent?: Json;
        content: { text: string }[];
      };
      return result.isError
        ? { ok: false, body: JSON.parse(result.content[0]?.text ?? '{}') as Json }
        : { ok: true, body: result.structuredContent ?? {} };
    };
    const requestId = randomUUID();
    const first = await save({
      request_id: requestId,
      app_id: blog.appId,
      table: 'posts',
      values: { title: '첫 글', summary: '요약', body: '본문 키: sk-ant-abcdefghijklmnopqrstuv' },
    });
    assert.equal(first.ok, true, JSON.stringify(first.body));
    assert.deepEqual([first.body.status, first.body.created], ['draft', true]);
    const rowId = String(first.body.row_id);
    const again = await save({
      request_id: requestId,
      app_id: blog.appId,
      table: 'posts',
      values: { title: 'x' },
    });
    assert.equal(again.body.row_id, rowId, '같은 request_id는 처음 줄');
    assert.equal(
      (
        await save({
          request_id: randomUUID(),
          app_id: blog.appId,
          table: 'plain',
          values: { name: 'a' },
        })
      ).ok,
      false,
      '공개하는 표가 아니면 app_data 제안으로',
    );
    assert.equal(
      (
        await save({
          request_id: randomUUID(),
          app_id: blog.appId,
          table: 'posts',
          values: { nope: 1 },
        })
      ).ok,
      false,
      '모르는 칸',
    );
    const [row] = rowsOf(await api.get(pubAdmin('/data/posts'), owner));
    assert.doesNotMatch(String(row?.body), /sk-ant-/, '글자 칸의 비밀값은 지운다');
    assert.equal(
      rowsOf(await blog.at('/api/community/data/posts')).length,
      0,
      '임시 줄은 보이지 않는다',
    );

    const edited = await save({
      request_id: randomUUID(),
      app_id: blog.appId,
      table: 'posts',
      row_id: rowId,
      values: { title: '고친 첫 글' },
    });
    assert.deepEqual([edited.ok, edited.body.created], [true, false]);

    const status = (value: string) =>
      api.request('PATCH', pubAdmin(`/data/posts/${rowId}/status`), owner, { status: value });
    assert.equal((await status('published')).status, 204);
    const feed = ok(await api.get(`/api/community/feed/${blog.appId}`));
    const [item] = feed.items as Json[];
    assert.deepEqual(
      [feed.table, item?.title, item?.summary, item?.path],
      ['posts', '고친 첫 글', '요약', `post.html?id=${rowId}`],
    );
    assert.ok(item?.publishedAt, '처음 공개한 때');
    const published = rowsOf(await blog.at('/api/community/data/posts'))[0] as Json;
    assert.equal(published.published_at, item?.publishedAt);
    const locked = await save({
      request_id: randomUUID(),
      app_id: blog.appId,
      table: 'posts',
      row_id: rowId,
      values: { title: '몰래' },
    });
    assert.equal(locked.ok, false, '공개한 줄은 에이전트가 고치지 못한다');

    // 내렸다 다시 공개해도 처음 공개한 때는 그대로
    assert.equal((await status('draft')).status, 204);
    assert.equal(
      ((await api.get(`/api/community/feed/${blog.appId}`)).json().items as Json[]).length,
      0,
    );
    assert.equal((await status('published')).status, 204);
    const back = ok(await api.get(`/api/community/feed/${blog.appId}`)).items as Json[];
    assert.equal(back[0]?.publishedAt, item?.publishedAt);

    const { history } = ok(await api.get(pubAdmin(`/data/posts/${rowId}/history`), owner)) as {
      history: Json[];
    };
    assert.equal(history.length, 4, '고치기 하나 + 공개 · 내림 · 공개');
    assert.equal(
      (history.at(-1)?.data as Json | undefined)?.title,
      '첫 글',
      '가장 오래된 기록은 처음 모습',
    );
    assert.equal(
      (await api.get(pubAdmin(`/data/posts/${rowId}/history`))).status,
      403,
      '기록은 관리자만',
    );
    // 기록 표는 고치거나 지울 수 없다 (서버 역할도)
    const db = api.service(Database);
    const schema = `app_${blog.appId.replaceAll('-', '')}`;
    await assert.rejects(db.sql.unsafe(`DELETE FROM "${schema}"."posts__history"`));
    // 줄을 지워도 기록은 남는다
    assert.equal(
      (await api.request('DELETE', pubAdmin(`/data/posts/${rowId}`), owner)).status,
      204,
    );
    const kept = ok(await api.get(pubAdmin(`/data/posts/${rowId}/history`), owner))
      .history as Json[];
    assert.equal(kept[0]?.change, 'delete');
  });

  test('RSS는 보이는 앱만: 비공개 앱은 방문자에게 없는 앱이고, feed가 없는 앱은 빈 목록', async () => {
    const hidden = await api.request('POST', '/api/apps', owner, {
      requestId: randomUUID(),
      kind: 'page',
      name: '숨은 앱',
      slug: `hidden-${mark}`,
    });
    const id = String(ok(hidden, 201).id);
    assert.equal((await api.get(`/api/community/feed/${id}`)).status, 404);
    assert.deepEqual(ok(await api.get(`/api/community/feed/${id}`, owner)).items, []);
    assert.equal((await api.get('/api/community/feed/not-an-id')).status, 400);
  });
});
