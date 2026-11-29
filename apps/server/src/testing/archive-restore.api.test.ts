import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, describe, test } from 'node:test';
import {
  ArchiveFile,
  ArchiveQuery,
  type ArchiveReport,
  ArchiveRestoreService,
  Database,
  OutboxWorker,
  SystemActor,
  VisitorActor,
  ZipFile,
} from '../modules/platform';
import { ApiClient, type ApiResult, type TestUser } from './api-client';
import { FreshDatabase } from './fresh-database';

// 복원 (docs/보관형식.md). 진짜 데이터로 채운 Moida을 내보내고, 새 DB의 빈 Moida에 들여와 다시 내보내 바이트까지 비교한다.
// 테스트 전용 DB는 다른 테스트의 데이터로 차 있어서, 파일 하나가 쓰는 Moida마다 새 DB를 만든다.

type Json = Record<string, unknown>;

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const system = new SystemActor();
const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const photo = (): Buffer => Buffer.concat([PNG, randomBytes(64)]);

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
      SELECT (SELECT count(*) FROM vault.nodes) + (SELECT count(*) FROM vault.edges)
           + (SELECT count(*) FROM vault.session_revisions) + (SELECT count(*) FROM vault.wiki_revisions)
           + (SELECT count(*) FROM vault.session_transcripts)
           + (SELECT count(*) FROM vault.post_marks) + (SELECT count(*) FROM blog.posts)
           + (SELECT count(*) FROM blog.post_revisions) + (SELECT count(*) FROM blog.assets)
           + (SELECT count(*) FROM blog.post_wiki_refs) AS n`;
    return Number(row?.n);
  }

  async tool(token: string, name: string, args: Json): Promise<Json> {
    const res = await this.api.mcp(token, 'tools/call', { name, arguments: args });
    assert.equal(res.status, 200, res.text);
    const result = res.json().result as { isError?: boolean; structuredContent?: Json };
    assert.notEqual(result.isError, true, res.text);
    return result.structuredContent ?? {};
  }

  /** 정리 권한까지 가진 기기 */
  tidyDevice(name: string): Promise<string> {
    return this.device(name, ['tidy', 'read_all', 'upload']);
  }

  /** 권한을 정해 연결한 기기 */
  async device(name: string, scopes: readonly string[]): Promise<string> {
    const { api, owner } = this;
    const token = await api.connectDevice(owner, name);
    const { devices } = ok(await api.get('/api/devices', owner)) as {
      devices: { id: string; name: string; version: number }[];
    };
    const device = devices.find((d) => d.name === name);
    ok(
      await api.request('PATCH', `/api/devices/${device?.id}`, owner, {
        scopes,
        version: device?.version,
      }),
    );
    return token;
  }

  async submit(token: string, ops: Json[]): Promise<{ id: string; ops: Json[] }> {
    const body = await this.tool(token, 'submit_changes', {
      request_id: randomUUID(),
      message: '정리',
      ops,
    });
    return { id: String(body.change_set_id), ops: body.ops as Json[] };
  }

  async revert(setId: string): Promise<void> {
    const [row] = await this.sql`SELECT version FROM vault.change_sets WHERE id = ${setId}`;
    ok(
      await this.api.request('POST', `/api/changes/${setId}/revert`, this.owner, {
        version: row?.version,
      }),
    );
  }

  async post(title: string, body: string, status?: string, more: Json = {}): Promise<Json> {
    const { api, owner } = this;
    const made = ok(
      await api.request('POST', '/api/posts', owner, {
        appId: await api.blogApp(owner),
        requestId: randomUUID(),
        title,
        body,
        ...more,
      }),
      201,
    );
    if (!status) return made;
    return ok(
      await api.request('POST', `/api/posts/${made.id}/status`, owner, {
        status,
        version: made.version,
      }),
    );
  }

  /** 앱 아이콘 올리기: 본문이 그림 파일 그대로라 fetch로 직접 보낸다 */
  async icon(appId: string, bytes: Buffer): Promise<void> {
    const [app] = await this.sql`SELECT version FROM blog.apps WHERE id = ${appId}`;
    const res = await fetch(`${this.api.baseUrl}/api/apps/${appId}/icon?version=${app?.version}`, {
      method: 'PUT',
      headers: { 'content-type': 'image/png', cookie: this.owner.header },
      body: new Uint8Array(bytes),
    });
    assert.equal(res.status, 200, await res.text());
  }

  /** 앱 코드 zip 올리기 (스토어 1-6). 공개 앱이면 확인 대기라 show로 공개한다 */
  async code(appId: string, files: Readonly<Record<string, string>>, show = false): Promise<void> {
    const zip = new ZipFile();
    for (const [name, text] of Object.entries(files)) zip.add(name, text);
    const [app] = await this.sql`SELECT version FROM blog.apps WHERE id = ${appId}`;
    const res = await fetch(
      `${this.api.baseUrl}/api/apps/${appId}/code/versions?version=${app?.version}&note=zip`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/zip', cookie: this.owner.header },
        body: new Uint8Array(zip.toBuffer()),
      },
    );
    const text = await res.text();
    assert.equal(res.status, 201, text);
    if (!show) return;
    const state = JSON.parse(text) as { version: number; latest: number };
    ok(
      await this.api.request('POST', `/api/apps/${appId}/code/current`, this.owner, {
        version: state.version,
        seq: state.latest,
      }),
    );
  }

  async upload(postId: unknown, bytes: Buffer): Promise<void> {
    const res = await fetch(`${this.api.baseUrl}/api/posts/${postId}/assets`, {
      method: 'POST',
      headers: { 'content-type': 'image/png', cookie: this.owner.header },
      body: new Uint8Array(bytes),
    });
    assert.equal(res.status, 201, await res.text());
  }
}

/** 원본에서 기억해 둘 것 */
class Seed {
  session = '';
  tricky = '';
  /** 원문만 있고 노트가 아직 없는 세션 */
  noteless = '';
  /** 원문 둘에 노트가 있는 세션 */
  transcripted = '';
  openWiki = '';
  privateWiki = '';
  aiWiki = '';
  deletedEdge: [string, string] = ['', ''];
  published = '';
  unlisted = '';
  /** 공개 앱 (주소 blog, 아이콘 있음) */
  blogApp = '';
  /** 비공개 앱과 그 안의 공개 글 */
  hiddenApp = '';
  hidden = '';
  iconPhoto: Buffer = Buffer.alloc(0);
  draftPhoto: Buffer = Buffer.alloc(0);
  openPhoto: Buffer = Buffer.alloc(0);
  loosePhoto: Buffer = Buffer.alloc(0);
}

const seed = new Seed();

/** 공개·비공개 wiki, 세션, 지운 선, 공개 · 비공개 앱, 임시·공개·링크만 글, 사진까지 진짜 길로 채운다 */
async function fill(c: Moida): Promise<void> {
  const { api, owner } = c;
  const device = await api.connectDevice(owner, 'source-laptop');
  const tidy = await c.tidyDevice('source-tidy');

  const category = ok(
    await api.request('POST', '/api/categories', owner, {
      requestId: randomUUID(),
      name: '구역: 하나',
      color: '#000000',
      description: '여러 줄\n기준',
    }),
    201,
  );
  await api.request('POST', '/api/categories', owner, {
    requestId: randomUUID(),
    name: '비어 있는 구역',
  });
  const open = ok(
    await api.request('POST', '/api/wikis', owner, {
      requestId: randomUUID(),
      title: '공개 "wiki"',
      bodyMd: '앞글\n\n## 배경\n\n[[다른 wiki]]\n\n```\n## 코드 안\n```\n\n## 배경\n\n둘째',
      categoryId: category.id,
    }),
    201,
  );
  seed.openWiki = String(open.id);
  ok(
    await api.request('PUT', `/api/wikis/${open.id}`, owner, {
      title: '공개 "wiki"',
      bodyMd: '앞글\n\n## 배경\n\n[[다른 wiki]]\n\n```\n## 코드 안\n```\n\n## 배경\n\n고친 둘째',
      visibility: 'public',
      version: open.version,
    }),
  );
  const closed = ok(
    await api.request('POST', '/api/wikis', owner, {
      requestId: randomUUID(),
      title: '비공개 wiki',
      bodyMd: '',
    }),
    201,
  );
  seed.privateWiki = String(closed.id);

  const created = await c.submit(tidy, [
    { op: 'wiki.create', payload: { title: 'AI wiki', body_md: '## 칸\n\nAI가 쓴 글' } },
    { op: 'wiki.create', payload: { title: '휴지통 갈 wiki', body_md: '곧 지움' } },
  ]);
  const [made] = await c.sql`
    SELECT seq, target_id FROM vault.change_ops WHERE change_set_id = ${created.id} ORDER BY seq`;
  seed.aiWiki = String(made?.target_id);
  const removable = await c.submit(tidy, [
    { op: 'wiki.create', payload: { title: '되돌릴 wiki', body_md: '곧 지움' } },
  ]);
  const [gone] = await c.sql`
    SELECT target_id FROM vault.change_ops WHERE change_set_id = ${removable.id}`;

  const save = async (more: Json): Promise<string> => {
    const saved = await c.tool(device, 'save_session', {
      request_id: randomUUID(),
      source_session_id: `conv-${randomUUID()}`,
      tool: 'claude-code',
      started_at: '2026-10-31T09:40:00.000Z',
      ...more,
    });
    return String(saved.session_id);
  };
  seed.session = await save({
    project: '../위험한/프로젝트',
    title: '보관 형식 만들기',
    tags: ['백업', '보관, 쉼표'],
    did: '복원을 만들었다',
    decisions: '빈 곳에만',
    quotes: '> "그대로"',
  });
  seed.tricky = await save({
    title: '칸 소제목이 글에 든 세션',
    did: '앞\n\n## 결정\n\n본문 안의 소제목',
    extra: '기타 칸',
  });
  await save({ project: '같은 곳', title: '같은 제목', did: '하나' });
  await save({ project: '같은 곳', title: '같은 제목', did: '둘' });
  const dangling = await save({ title: '지운 wiki의 세션', did: '대표가 휴지통에 간다' });
  const transcript = async (conversation: string, text: string, more: Json = {}) => {
    const saved = await c.tool(device, 'save_transcript', {
      request_id: randomUUID(),
      source_session_id: conversation,
      tool: 'claude-code',
      started_at: '2026-11-01T08:00:00.000Z',
      text,
      ...more,
    });
    return String(saved.session_id);
  };
  seed.noteless = await transcript(
    `conv-${randomUUID()}`,
    '사람: 원문만 있는 대화\n\nAI: ---\n\n## 한 일\n\n원문 안의 소제목',
  );
  const both = `conv-${randomUUID()}`;
  seed.transcripted = await transcript(both, '사람: 첫 원문', { title: '원문과 노트' });
  await transcript(both, '사람: 첫 원문\r\nAI: 더 길어진 원문 😀');
  await save({ source_session_id: both, title: '원문과 노트', did: '원문 둘에 노트 하나' });
  await c.sql`UPDATE vault.sessions SET noted_seq = 2 WHERE node_id = ${seed.transcripted}`;
  await c.sql`UPDATE vault.sessions SET visibility = 'public' WHERE node_id = ${seed.tricky}`;

  await c.submit(tidy, [
    { op: 'session.assign', target_id: seed.session, payload: { wiki_id: seed.openWiki } },
    { op: 'session.assign', target_id: dangling, payload: { wiki_id: gone?.target_id } },
    { op: 'edge.add', payload: { src: seed.openWiki, dst: seed.aiWiki, kind: 'link' } },
    { op: 'edge.add', payload: { src: seed.session, dst: seed.aiWiki, kind: 'material' } },
    { op: 'edge.add', payload: { src: gone?.target_id, dst: seed.aiWiki, kind: 'link' } },
  ]);
  await c.sql`UPDATE vault.sessions SET pinned_sections = '{#wiki}' WHERE node_id = ${seed.session}`;
  await c.sql`
    UPDATE vault.edges SET weight = 0.37, pinned = true, origin = 'human'
    WHERE src = ${seed.openWiki} AND dst = ${seed.aiWiki}`;
  // 사람이 되돌린 선: 사람이 지운 선으로 남는다
  seed.deletedEdge = [seed.privateWiki, seed.aiWiki];
  const toDelete = await c.submit(tidy, [
    {
      op: 'edge.add',
      payload: { src: seed.deletedEdge[0], dst: seed.deletedEdge[1], kind: 'link' },
    },
  ]);
  await c.revert(toDelete.id);
  await c.revert(removable.id);

  seed.openPhoto = photo();
  seed.draftPhoto = photo();
  seed.loosePhoto = photo();
  seed.iconPhoto = photo();
  // 앱 (스토어 1-3): 글이 드는 공개 앱에 아이콘을 달고, 공개 글이 든 비공개 앱을 하나 더
  seed.blogApp = await api.blogApp(owner);
  await c.icon(seed.blogApp, seed.iconPhoto);
  // 첫 화면 고정 (스토어 2단계): 앱 파일에 home으로 나가고 그대로 돌아온다
  const pinned = await api.request('PUT', '/api/apps/home', owner, { appId: seed.blogApp });
  assert.equal(pinned.status, 204, pinned.text);
  const hidden = ok(
    await api.request('POST', '/api/apps', owner, {
      requestId: randomUUID(),
      kind: 'magazine',
      name: '비공개 잡지',
      slug: 'hidden',
      description: '아직 열지 않음',
      sort: 5,
    }),
    201,
  );
  seed.hiddenApp = String(hidden.id);
  // 앱 코드 (스토어 1-6c): 보이는 버전만 나간다. 공개 앱의 확인 대기 버전 2는 빠지고, 비공개 앱은 바로 보인다
  await c.code(seed.blogApp, { 'index.html': '<p>블로그 첫 화면</p>', 'style.css': 'p{}' }, true);
  await c.code(seed.blogApp, { 'index.html': '<p>확인 대기</p>' });
  await c.code(seed.hiddenApp, {
    'index.html': '<p>비공개 앱</p>',
    'part.html': '<b>비공개</b>',
    'moida.json': '{"moida":1,"hosts":["fonts.example.com"]}',
  });
  const inside = await c.post('비공개 앱의 글', '앱이 닫혀 있다', 'published', {
    appId: seed.hiddenApp,
  });
  seed.hidden = String(inside.id);
  const published = await c.post(
    '공개 글',
    `첫 줄\n\n![사진](/api/files/${sha256(seed.openPhoto)})\n\n::: center\n가운데\n:::\n`,
    'published',
    { tags: ['태그 하나', '둘'], align: 'center' },
  );
  seed.published = String(published.id);
  await c.upload(published.id, seed.openPhoto);
  await c.sql`UPDATE blog.posts SET main_wiki_id = ${seed.openWiki}
    WHERE id IN ${c.sql([seed.published, seed.hidden])}`;
  for (const wiki of [seed.aiWiki, seed.privateWiki])
    await c.sql`INSERT INTO blog.post_wiki_refs (post_id, wiki_id) VALUES (${seed.published}, ${wiki})`;

  const unlisted = await c.post('링크만 글', '주소로만', 'unlisted');
  seed.unlisted = String(unlisted.id);
  const draft = await c.post(
    '임시 글',
    `![사진](/api/files/${sha256(seed.draftPhoto)})\n![같이 씀](/api/files/${sha256(seed.openPhoto)})`,
  );
  await c.upload(draft.id, seed.draftPhoto);
  await c.upload(draft.id, seed.openPhoto);
  await c.upload(draft.id, seed.loosePhoto); // 본문이 쓰지 않는 사진
  await places(c, String(unlisted.id));
  const lowered = await c.post('공개했다 내린 글', '본문', 'published');
  ok(
    await api.request('POST', `/api/posts/${lowered.id}/status`, owner, {
      status: 'draft',
      version: lowered.version,
    }),
  );
  const trashed = await c.post('휴지통 글', '지움');
  await c.upload(trashed.id, photo());
  ok(await api.request('DELETE', `/api/posts/${trashed.id}`, owner, { version: trashed.version }));
}

/**
 * 메뉴 · 매거진 호 · AI가 만든 페이지 (2026-11-28 백업 누락): 공개 앱의 글 메뉴(공개 글이 든다) · 호 메뉴와 발행한 호(링크만 글이 든다) ·
 * 페이지 메뉴와 공개 페이지, 비공개 앱의 호 메뉴와 만드는 중인 호, 앱 밖의 비공개 페이지. 페이지 파일은 앱 코드가 올린 파일을 그대로 쓴다
 */
async function places(c: Moida, unlisted: string): Promise<void> {
  const [app] = await c.sql`SELECT space_id FROM blog.apps WHERE id = ${seed.blogApp}`;
  const space = String(app?.space_id);
  const menu = async (appId: string, kind: string, slug: string, sort: number) => {
    const [row] = await c.sql`
      INSERT INTO blog.menus (space_id, app_id, name, slug, kind, sort, rss)
      VALUES (${space}, ${appId}, ${`메뉴 ${slug}`}, ${slug}, ${kind}, ${sort}, ${kind !== 'pages'})
      RETURNING id`;
    return String(row?.id);
  };
  const posts = await menu(seed.blogApp, 'posts', 'notes', 1);
  const issues = await menu(seed.blogApp, 'issues', 'magazine', 2);
  const pages = await menu(seed.blogApp, 'pages', 'works', 3);
  const drafts = await menu(seed.hiddenApp, 'issues', 'inside', 1);
  const [issue] = await c.sql`
    INSERT INTO blog.issues (space_id, menu_id, number, title, intro, status, published_at)
    VALUES (${space}, ${issues}, 1, '창간호', ${'첫 호\n소개'}, 'published', '2026-11-01T00:00:00Z')
    RETURNING id`;
  await c.sql`INSERT INTO blog.issues (space_id, menu_id, number, title)
    VALUES (${space}, ${drafts}, 1, '만드는 중인 호')`;
  await c.sql`UPDATE blog.posts SET menu_id = ${posts} WHERE id = ${seed.published}`;
  await c.sql`UPDATE blog.posts SET issue_id = ${String(issue?.id)}, issue_order = 1 WHERE id = ${unlisted}`;
  const [code] = await c.sql`
    SELECT files FROM blog.app_code_versions WHERE app_id = ${seed.blogApp} ORDER BY seq LIMIT 1`;
  const page = async (
    name: string,
    visibility: string,
    appId: string | null,
    menuId: string | null,
  ) => {
    const [row] = await c.sql`
      INSERT INTO blog.pages (space_id, name, title, visibility, current_seq, revisions, direction, app_id, menu_id)
      VALUES (${space}, ${name}, ${`페이지 ${name}`}, ${visibility}, 1, 1, ${'매주\n자라는 표'}, ${appId}, ${menuId})
      RETURNING id`;
    await c.sql`
      INSERT INTO blog.page_revisions (page_id, seq, files, task_id, run_id)
      VALUES (${String(row?.id)}, 1, ${c.sql.json(code?.files as never)}, ${randomUUID()}, ${randomUUID()})`;
  };
  await page('works-page', 'public', seed.blogApp, pages);
  await page('alone', 'private', null, null);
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

const pathOf = (files: readonly ArchiveFile[], part: string): string => {
  const found = files.find((f) => f.path.endsWith('.md') && f.asText().includes(part));
  assert.ok(found, part);
  return found.path;
};

/** 앞부분 끝에 모르는 키를 더한다 */
const withUnknownKeys = (text: string): string =>
  text.replace('\n---\n\n', '\nmy_note: "손으로: 적음"\naliases:\n  - 별칭 하나\n  - 둘\n---\n\n');

function assertSameFiles(actual: readonly ArchiveFile[], wanted: readonly ArchiveFile[]): void {
  assert.deepEqual(
    actual.map((f) => f.path),
    wanted.map((f) => f.path),
  );
  const expected = new Map(wanted.map((f) => [f.path, f]));
  for (const file of actual)
    assert.equal(file.asText(), expected.get(file.path)?.asText(), file.path);
  for (const file of actual) assert.ok(file.body.equals(expected.get(file.path)?.body as Buffer));
  for (const file of actual)
    assert.equal(file.isPrivateArea(), expected.get(file.path)?.isPrivateArea(), file.path);
}

let source: Moida;
let target: Moida;
let exported: readonly ArchiveFile[];
let tampered: readonly ArchiveFile[];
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
  const wiki = pathOf(exported, seed.aiWiki);
  const session = pathOf(exported, seed.session);
  const post = pathOf(exported, seed.published);
  tampered = [wiki, session, post].reduce(
    (all, path) => swap(all, path, withUnknownKeys),
    exported,
  );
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
    assert.deepEqual(
      [...report.counts],
      [
        ['카테고리', 2],
        ['wiki', 4],
        ['세션', 7],
        ['원문', 3],
        ['선', 3],
        ['앱', 2],
        ['앱 코드', 2],
        ['메뉴', 6],
        ['호', 2],
        ['글', 5],
        ['페이지', 2],
        ['사진', 4],
      ],
    );
    assert.match(
      report.summary,
      /세션 7개 · 원문 3개 · 선 3개 · 앱 2개 · 앱 코드 2개 · 메뉴 6개 · 호 2개 · 글 5개 · 페이지 2개 · 사진 4개/,
    );
    assert.equal(await target.rows(), 0);
    const [row] = await target.sql`SELECT count(*)::int AS n FROM platform.blobs`;
    assert.equal(row?.n, 0);
  });

  test('옛 이름의 보관 파일(cairn.json · cairn_ 키, 2026-11-28 이름 바꾸기 전의 백업)도 같은 개수로 읽는다', async () => {
    // 글자 파일(md · yml · json)만 옛 이름으로 되돌린다: 사진 · 그림은 그대로
    const old = exported.map((f) => {
      const path = f.path.replace(/(^|\/)moida\.json$/, '$1cairn.json');
      if (!/\.(md|ya?ml|json)$/.test(f.path))
        return path === f.path ? f : ArchiveFile.text(path, f.asText());
      return ArchiveFile.text(path, f.asText().replace(/\bmoida_/g, 'cairn_'));
    });
    assert.ok(old.some((f) => f.path === 'cairn.json'));
    assert.ok(!old.some((f) => f.path.endsWith('moida.json')));
    const report = await target.restores.preview(system, old);
    const expected = await target.restores.preview(system, exported);
    assert.deepEqual([...report.counts], [...expected.counts]);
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
    await refuses(
      swap(exported, pathOf(exported, seed.aiWiki), (t) =>
        t.replace('moida_format: 1', 'moida_format: 2'),
      ),
      /더 새로운 형식이에요 \(2\)/,
    );
  });

  test('깨진 내용은 어느 파일인지 알려 주고 멈춘다', async () => {
    const wiki = pathOf(exported, seed.aiWiki);
    await refuses(
      swap(exported, wiki, (t) => t.replace(/^---\n/, '')),
      /앞부분\(---\)이 없어요/,
    );
    await refuses(
      swap(exported, wiki, (t) => t.replace('visibility: private', 'visibility: 이상함')),
      /visibility은\(는\) private · public 중 하나/,
    );
    await refuses(
      swap(exported, 'vault/graph.json', () => '{"edges":'),
      /graph\.json: JSON으로 읽을 수 없어요/,
    );
    await refuses(
      swap(exported, pathOf(exported, seed.session), (t) => t.replace(/## 한 일[\s\S]*/, '')),
      /한 일 · 결정/,
    );
    await refuses(
      swap(exported, pathOf(exported, seed.aiWiki), (t) =>
        t.replace('moida_type: wiki', 'moida_type: post'),
      ),
      /종류가 wiki이어야/,
    );
    await refuses(
      [...exported, ArchiveFile.text('vault/모르는.txt', '?')],
      /모르는 파일이에요: vault\/모르는\.txt/,
    );
    // 앱 코드: 없는 앱의 코드 · 문 없는 묶음 · 틀린 바깥 주소는 들어오지 못한다
    await refuses(
      [...exported, ArchiveFile.text('blog/apps/없는앱/code/index.html', '<p></p>')],
      /없는 앱의 코드예요: blog\/apps\/없는앱\/code\//,
    );
    await refuses(
      exported.filter((f) => f.path !== 'blog/apps/hidden/code/index.html'),
      /앱 hidden의 코드: index\.html이 없어요/,
    );
    await refuses(
      swap(exported, 'blog/apps/hidden/code/moida.json', () => '{"moida":1,"hosts":["*.x.com"]}'),
      /앱 hidden의 코드: 바깥 주소는 정확한 호스트 이름만/,
    );
    await refuses(
      [...exported, ArchiveFile.text('blog/_meta/모르는.yml', '?')],
      /모르는 파일이에요: blog/,
    );
    await refuses(
      [...exported, ArchiveFile.bytes(pathOf(exported, seed.aiWiki), Buffer.from('둘'))],
      /같은 경로가 두 번/,
    );
    await refuses(
      [...swap(exported, 'vault/categories.yml', () => '[]\n')],
      /없는 카테고리를 가리켜요/,
    );
    await refuses(
      exported.filter((f) => f.path !== 'blog/apps/hidden.yml'),
      /글 [^:]+: 없는 앱을 가리켜요/,
    );
    await refuses(
      swap(exported, pathOf(exported, '앱이 닫혀 있다'), (t) => t.replace(/^moida_app: .*\n/m, '')),
      /앱 밖의 글은 공개할 수 없어요/,
    );
    await refuses(
      swap(exported, 'blog/apps/hidden.yml', (t) => `${t}  theme: dark\n`),
      /blog\/apps\/hidden\.yml: 앱 파일에는 모르는 키를 둘 수 없어요: theme/,
    );
    await refuses(
      swap(exported, 'blog/apps/hidden.yml', (t) => t.replace('slug: hidden', 'slug: admin')),
      /admin는 앱 주소로 쓸 수 없어요/,
    );
    await refuses(
      swap(exported, 'blog/apps/hidden.yml', (t) => t.replace('kind: magazine', 'kind: shop')),
      /kind은\(는\) blog · magazine · page · community 중 하나/,
    );
  });

  test('원문이 세션 · 번호 · 내용과 맞지 않으면 어느 파일인지 알려 주고 멈춘다', async () => {
    const first = `vault/transcripts/${seed.transcripted}/1.md`;
    const second = `vault/transcripts/${seed.transcripted}/2.md`;
    const body = (text: string) => (t: string) =>
      t.replace(/\n---\n\n[\s\S]*$/, `\n---\n\n${text}`);
    await refuses(
      swap(exported, first, (t) => t.replace(seed.transcripted, randomUUID())),
      /1\.md: 없는 세션의 원문이에요/,
    );
    await refuses(
      exported.filter((f) => f.path !== first),
      /2\.md: 원문 번호가 1부터 이어지지 않아요 \(1번이 없어요\)/,
    );
    await refuses(
      swap(exported, second, body('사람: 첫 원문')),
      /2\.md: 같은 내용의 원문이 이미 있어요/,
    );
    await refuses(swap(exported, first, body('')), /1\.md: 원문은 1~1,000,000자예요/);
    await refuses(swap(exported, first, body('가'.repeat(1_000_001))), /원문은 1~1,000,000자예요/);
    await refuses(
      swap(exported, first, (t) => t.replace('seq: 1', 'seq: 0')),
      /seq는 1 이상의 정수/,
    );
    await refuses(
      swap(exported, first, withUnknownKeys),
      /모르는 앞부분 키를 둘 수 없어요: my_note, aliases/,
    );
    await refuses(
      swap(exported, pathOf(exported, seed.noteless), (t) => `${t}## 한 일\n\n손으로 씀\n`),
      /노트 없는 세션\(moida_note: false\)인데 본문 · 태그가 있어요/,
    );
    await refuses(
      swap(exported, pathOf(exported, seed.transcripted), (t) =>
        t.replace('moida_noted_seq: 2', 'moida_noted_seq: 3'),
      ),
      /노트를 쓴 원문\(3번\)이 없어요/,
    );
  });

  test('사진 내용이 이름의 해시와 다르면 멈추고, 사진이 아닌 파일은 들어오지 못한다', async () => {
    const path = `assets/${sha256(seed.openPhoto)}.png`;
    await refuses(
      exported.map((f) => (f.path === path ? ArchiveFile.bytes(path, photo()) : f)),
      /내용이 파일 이름의 해시와 달라요/,
    );
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    await refuses(
      [...exported, ArchiveFile.bytes(`assets/${sha256(svg)}.png`, svg)],
      /확장자와 다른 형식의 파일/,
    );
    await refuses(
      [...exported, ArchiveFile.bytes('assets/이름.png', PNG)],
      /모르는 파일이에요: assets/,
    );
  });

  test('글이 묶음에 없는 메뉴를 가리키거나, 이름 폴더의 페이지 파일에 앞부분이 없으면 멈춘다', async () => {
    await refuses(
      exported.filter((f) => f.path !== 'blog/apps/blog/menus.yml'),
      /메뉴/,
    );
    await refuses(
      exported.filter((f) => f.path !== 'blog/pages/alone.yml'),
      /없는 페이지의 파일이에요: blog\/pages\/alone\//,
    );
  });

  test('들여올 내용이 없으면 멈춘다', async () => {
    await refuses(
      exported.filter((f) => f.path === 'moida.json'),
      /들여올 내용이 없어요/,
    );
  });

  test('쓰다가 실패하면 트랜잭션이 되돌아가 비어 있는 채로 남는다', async () => {
    const graph = swap(exported, 'vault/graph.json', (t) =>
      t.replace('"kind": "link"', '"kind": "없는 종류"'),
    );
    await target.restores.preview(system, graph);
    await assert.rejects(target.restore(graph));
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
  let tidy: string;

  before(async () => {
    report = await target.restore(ArchiveFile.unzip(zipOf(tampered)));
    again = await target.files();
    tidy = await target.tidyDevice('target-tidy');
  });

  test('파일 목록과 내용이 바이트까지 같다 (모르는 앞부분 키 포함)', () => {
    assertSameFiles(again, tampered);
    assert.ok(zipOf(again).equals(zipOf(tampered)), 'zip도 같다');
  });

  test('휴지통에 간 것과 그 끝점의 선은 처음부터 파일에 없다', () => {
    const graph = JSON.parse(
      exported.find((f) => f.path === 'vault/graph.json')?.asText() ?? '{}',
    ) as { edges: Json[] };
    assert.equal(graph.edges.length, 3);
    assert.equal(exported.filter((f) => f.path.startsWith('assets/')).length, 4, '아이콘 포함');
    const dangling = exported.find((f) => f.asText().includes('지운 wiki의 세션'))?.asText();
    assert.ok(dangling);
    assert.equal(dangling.includes('moida_wiki'), false);
  });

  test('결과를 알린다', () => {
    assert.equal(report.counts.get('세션'), 7);
    assert.equal(report.counts.get('원문'), 3);
    assert.equal(report.counts.get('앱'), 2);
    assert.equal(report.counts.get('앱 코드'), 2);
    assert.equal(report.counts.get('메뉴'), 6, '앱의 시작 메뉴 둘 포함');
    assert.equal(report.counts.get('호'), 2);
    assert.equal(report.counts.get('페이지'), 2);
    assert.deepEqual(report.notes, []);
  });

  test('메뉴 · 호 · 페이지가 돌아오고, 공개 저장소로는 공개 앱의 메뉴 · 발행한 호 · 공개 페이지만 나간다 (2026-11-28)', async () => {
    const shared = again.filter((f) => !f.isPrivateArea()).map((f) => f.path);
    for (const path of [
      'blog/apps/blog/menus.yml',
      'blog/apps/blog/issues/magazine/1.yml',
      'blog/pages/works-page.yml',
      'blog/pages/works-page/index.html',
    ])
      assert.ok(shared.includes(path), path);
    for (const part of ['/issues/inside/', 'blog/pages/alone'])
      assert.ok(!shared.some((p) => p.includes(part)), part);
    const [post] = await target.sql`
      SELECT p.menu_id, m.slug FROM blog.posts p JOIN blog.menus m ON m.id = p.menu_id
      WHERE p.id = ${seed.published}`;
    assert.equal(post?.slug, 'notes');
    const [issued] = await target.sql`
      SELECT i.number, i.status, p.issue_order FROM blog.posts p JOIN blog.issues i ON i.id = p.issue_id
      WHERE p.id = ${seed.unlisted}`;
    assert.deepEqual([issued?.number, issued?.status, issued?.issue_order], [1, 'published', 1]);
    const pages = await target.sql`
      SELECT p.name, p.current_seq, p.revisions, p.direction, r.note
      FROM blog.pages p JOIN blog.page_revisions r ON r.page_id = p.id ORDER BY p.name`;
    assert.deepEqual(
      pages.map((p) => [p.name, p.current_seq, p.revisions, p.direction, p.note]),
      [
        ['alone', 1, 1, '매주\n자라는 표', '백업에서 복원'],
        ['works-page', 1, 1, '매주\n자라는 표', '백업에서 복원'],
      ],
    );
  });

  test('id·종류가 그대로이고 판은 첫 판 하나다', async () => {
    for (const [table, id] of [
      ['session', seed.session],
      ['wiki', seed.openWiki],
    ]) {
      const [row] = await target.sql`SELECT kind FROM vault.nodes WHERE id = ${id ?? ''}`;
      assert.equal(row?.kind, table);
    }
    const heads = await target.sql`
      SELECT s.revision_count, s.head_revision_id, r.id, r.seq, r.kind, r.parent_ids, r.actor_type,
             s.version, s.tidy_requested_seq
      FROM vault.sessions s JOIN vault.session_revisions r ON r.session_id = s.node_id`;
    assert.equal(heads.length, 6, '노트 없는 세션은 판이 없다');
    for (const h of heads) {
      assert.equal(h.head_revision_id, h.id);
      assert.deepEqual(
        [h.revision_count, h.seq, h.kind, h.actor_type, h.version],
        [1, 1, 'origin', 'system', 1],
      );
      assert.deepEqual(h.parent_ids, []);
    }
    const wikis = await target.sql`
      SELECT w.revision_count, w.head_revision_id, r.id, r.seq, r.change_set_id
      FROM vault.wikis w JOIN vault.wiki_revisions r ON r.wiki_id = w.node_id`;
    assert.equal(wikis.length, 4);
    for (const w of wikis) assert.deepEqual([w.revision_count, w.seq], [1, 1]);
    for (const w of wikis) assert.equal(w.head_revision_id, w.id);
    const posts = await target.sql`
      SELECT p.head_revision_id, r.id, r.seq FROM blog.posts p JOIN blog.post_revisions r ON r.post_id = p.id`;
    assert.equal(posts.length, 5);
    for (const p of posts) assert.deepEqual([p.seq, p.head_revision_id], [1, p.id]);
  });

  test('칸·해시·찾기용 글이 원본의 지금 판과 같다', async () => {
    const wikis = (c: Moida) => c.sql`
      SELECT w.node_id, w.head_text, r.sections, r.section_hashes, r.content_hash
      FROM vault.wikis w JOIN vault.wiki_revisions r ON r.id = w.head_revision_id
      JOIN vault.nodes n ON n.id = w.node_id WHERE n.deleted_at IS NULL ORDER BY w.node_id`;
    assert.deepEqual([...(await wikis(target))], [...(await wikis(source))]);

    const sessions = (c: Moida) => c.sql`
      SELECT s.node_id, s.head_title, s.head_text, r.sections, r.section_hashes, r.content_hash, r.body_md
      FROM vault.sessions s JOIN vault.session_revisions r ON r.id = s.head_revision_id
      WHERE s.node_id <> ${seed.tricky} ORDER BY s.node_id`;
    assert.deepEqual([...(await sessions(target))], [...(await sessions(source))]);

    const posts = (c: Moida) => c.sql`
      SELECT id, slug, status, title, excerpt, head_text, tags, align, main_wiki_id, published_at
      FROM blog.posts WHERE deleted_at IS NULL ORDER BY id`;
    assert.deepEqual([...(await posts(target))], [...(await posts(source))]);
  });

  test('원문과 노트 없는 세션이 돌아온다 (번호 · 내용 · 해시 · 시각, 노트를 쓴 원문 번호)', async () => {
    const texts = (c: Moida) => c.sql`
      SELECT id, session_id, seq, text, content_hash, created_at
      FROM vault.session_transcripts ORDER BY session_id, seq`;
    const restored = [...(await texts(target))];
    assert.equal(restored.length, 3);
    assert.deepEqual(restored, [...(await texts(source))]);
    const [by] = await target.sql`
      SELECT array_agg(DISTINCT actor_type) AS kinds, bool_and(redactions IS NULL) AS clean
      FROM vault.session_transcripts`;
    assert.deepEqual([by?.kinds, by?.clean], [['system'], true]);
    const sessions = async (c: Moida) =>
      (
        await c.sql`
          SELECT node_id, head_title, head_revision_id IS NULL AS noteless, revision_count,
                 transcript_count, noted_seq
          FROM vault.sessions ORDER BY node_id`
      ).filter((r) => [seed.noteless, seed.transcripted].includes(String(r.node_id)));
    const back = await sessions(target);
    assert.deepEqual(back, await sessions(source));
    assert.deepEqual(
      back.map((r) => [
        r.node_id,
        r.head_title,
        r.noteless,
        r.revision_count,
        r.transcript_count,
        r.noted_seq,
      ]),
      [
        [seed.noteless, null, true, 0, 1, 0],
        [seed.transcripted, '원문과 노트', false, 1, 2, 2],
      ].sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    );
  });

  test('칸 소제목이 글에 든 세션도 본문은 그대로다', async () => {
    const [row] = await target.sql`
      SELECT r.body_md, r.sections FROM vault.session_revisions r WHERE r.session_id = ${seed.tricky}`;
    assert.ok(String(row?.body_md).includes('## 결정\n\n본문 안의 소제목'));
    assert.equal((row?.sections as Json | undefined)?.extra, '기타 칸');
  });

  test('공개 범위와 사람이 고친 표시가 돌아온다', async () => {
    const pins = (c: Moida) => c.sql`
      SELECT node_id, visibility, origin, pinned_sections FROM vault.wikis ORDER BY node_id`;
    const live = (await pins(source)).filter((r) =>
      [seed.openWiki, seed.privateWiki, seed.aiWiki].includes(String(r.node_id)),
    );
    const restored = (await pins(target)).filter((r) =>
      [seed.openWiki, seed.privateWiki, seed.aiWiki].includes(String(r.node_id)),
    );
    assert.deepEqual([...restored], [...live]);
    const [session] = await target.sql`
      SELECT pinned_sections, wiki_id FROM vault.sessions WHERE node_id = ${seed.session}`;
    assert.deepEqual(session?.pinned_sections, ['#wiki']);
    assert.equal(session?.wiki_id, seed.openWiki);
    const categories = (c: Moida) => c.sql`
      SELECT node_id, name, slug, color, description, sort, origin, pinned FROM vault.categories ORDER BY node_id`;
    assert.deepEqual([...(await categories(target))], [...(await categories(source))]);
  });

  test('선의 출처·고정·지운 흔적이 돌아온다', async () => {
    const edges = (c: Moida) => c.sql`
      SELECT e.id, e.src, e.dst, e.kind, e.weight, e.origin, e.pinned, e.deleted_at, e.deleted_by_type
      FROM vault.edges e
      JOIN vault.nodes a ON a.id = e.src AND a.deleted_at IS NULL
      JOIN vault.nodes b ON b.id = e.dst AND b.deleted_at IS NULL
      ORDER BY e.id`;
    const restored = [...(await edges(target))];
    assert.deepEqual(restored, [...(await edges(source))]);
    assert.ok(restored.some((e) => e.weight === 0.37 && e.pinned === true && e.origin === 'human'));
    assert.ok(restored.some((e) => e.deleted_by_type === 'user' && e.deleted_at !== null));
  });

  test('글 자리 사본이 바로 맞고, 이벤트는 하나도 남지 않는다', async () => {
    const [mark] =
      await target.sql`SELECT * FROM vault.post_marks WHERE post_id = ${seed.published}`;
    assert.equal(mark?.title, '공개 글');
    assert.equal(mark?.status, 'published');
    assert.equal(mark?.main_wiki_id, seed.openWiki);
    assert.deepEqual(
      [...((mark?.ref_wiki_ids ?? []) as string[])].sort(),
      [seed.aiWiki, seed.privateWiki].sort(),
    );
    assert.equal(mark?.post_version, 1);
    const [link] =
      await target.sql`SELECT status FROM vault.post_marks WHERE post_id = ${seed.unlisted}`;
    assert.equal(link?.status, 'draft', '링크만 공개는 그래프에서 임시와 같다');
    const [events] = await target.sql`
      SELECT count(*)::int AS n FROM platform.outbox
      WHERE topic LIKE 'vault.%' OR topic LIKE 'blog.%' OR topic LIKE 'task.%'`;
    assert.equal(events?.n, 0);
    const res = await target.api.get('/api/graph/public');
    assert.ok(res.text.includes('공개 글'), '방문자 그래프에 글이 나온다');
    assert.equal(res.text.includes('비공개 앱의 글'), false, '비공개 앱의 글은 숨는다');
    const full = await target.api.get('/api/graph', target.owner);
    assert.ok(full.text.includes('비공개 앱의 글'), '관리자 그래프에는 있다');
  });

  test('앱이 id · 종류 · 공개 여부 · 아이콘째 돌아오고, 글이 든 앱과 그래프 사본이 맞는다', async () => {
    const apps = await target.sql`
      SELECT id, kind, name, slug, description, visibility, sort, icon_blob_hash, home, version
      FROM blog.apps ORDER BY sort`;
    assert.deepEqual(
      apps.map((a) => ({ ...a })),
      [
        {
          id: seed.blogApp,
          kind: 'blog',
          name: '블로그',
          slug: 'blog',
          description: '',
          visibility: 'public',
          sort: 0,
          icon_blob_hash: sha256(seed.iconPhoto),
          home: true,
          version: 1,
        },
        {
          id: seed.hiddenApp,
          kind: 'magazine',
          name: '비공개 잡지',
          slug: 'hidden',
          description: '아직 열지 않음',
          visibility: 'private',
          sort: 5,
          icon_blob_hash: null,
          home: false,
          version: 1,
        },
      ],
    );
    const posts = await target.sql`
      SELECT p.id, p.app_id, m.app_id AS mark_app FROM blog.posts p
      JOIN vault.post_marks m ON m.post_id = p.id WHERE p.id IN ${target.sql([seed.published, seed.hidden])}`;
    const byId = new Map(posts.map((p) => [p.id, [p.app_id, p.mark_app]]));
    assert.deepEqual(byId.get(seed.published), [seed.blogApp, seed.blogApp]);
    assert.deepEqual(byId.get(seed.hidden), [seed.hiddenApp, seed.hiddenApp]);
    const marks = await target.sql`SELECT app_id, public, app_version FROM vault.app_marks`;
    assert.deepEqual(
      new Map(marks.map((m) => [m.app_id, [m.public, m.app_version]])),
      new Map([
        [seed.blogApp, [true, 1]],
        [seed.hiddenApp, [false, 1]],
      ]),
    );
  });

  test('앱마다 보이던 코드가 버전 1(복원)로 돌아온다: 확인 대기 버전은 없고, 비공개 앱의 코드는 공개 저장소로 나가지 않는다', async () => {
    const code = exported.filter((f) => f.path.includes('/code/'));
    assert.deepEqual(
      code.map((f) => [f.path, f.isPrivateArea()]),
      [
        ['blog/apps/blog/code/index.html', false],
        ['blog/apps/blog/code/style.css', false],
        ['blog/apps/hidden/code/index.html', true],
        ['blog/apps/hidden/code/moida.json', true],
        ['blog/apps/hidden/code/part.html', true],
      ],
    );
    assert.equal(code[0]?.asText(), '<p>블로그 첫 화면</p>', '확인 대기 버전이 아니라 보이던 버전');
    const rows = await target.sql`
      SELECT a.slug, a.code_seq, a.code_pending_seq, a.code_versions, v.seq, v.source
      FROM blog.apps a JOIN blog.app_code_versions v ON v.app_id = a.id ORDER BY a.slug`;
    assert.deepEqual(
      rows.map((r) => ({ ...r })),
      ['blog', 'hidden'].map((slug) => ({
        slug,
        code_seq: 1,
        code_pending_seq: null,
        code_versions: 1,
        seq: 1,
        source: 'restore',
      })),
    );
    // 선언서에 render static이 없는 백업은 템플릿 앱 시절의 것일 수 있어 표시를 남긴다.
    // 화면에 템플릿 글({{)이 없으니 전환하지 않고 그대로 보인다 (전환은 아래 '옛 템플릿 백업' 테스트)
    const [app] = await target.sql`SELECT code_manifest FROM blog.apps WHERE slug = 'blog'`;
    assert.equal(
      (app?.code_manifest as Json | undefined)?.render,
      'template',
      '전환이 알아보는 표시',
    );
    const screen = ok(await target.api.get('/api/apps/site/blog/screen?path='));
    assert.equal((screen.static as Json).text, '<p>블로그 첫 화면</p>');
    assert.deepEqual(screen.hosts, []);
  });

  test('방문자는 공개된 글·wiki·사진만 본다', async () => {
    const { api } = target;
    assert.equal((await api.get(`/api/files/${sha256(seed.openPhoto)}`)).status, 200);
    assert.equal((await api.get(`/api/files/${sha256(seed.draftPhoto)}`)).status, 404);
    assert.equal((await api.get(`/api/wikis/${seed.privateWiki}`)).status, 404);
    assert.equal((await api.get(`/api/wikis/${seed.openWiki}`)).status, 200);
    const list = await api.get('/api/posts');
    assert.ok(list.text.includes('공개 글'));
    assert.equal(list.text.includes('임시 글'), false);
    assert.equal(list.text.includes('링크만 글'), false);
    assert.equal(list.text.includes('비공개 앱의 글'), false);
    assert.equal((await api.get('/api/apps/by-slug/blog/icon')).status, 200, '공개 앱의 아이콘');
    assert.equal((await api.get('/api/apps/by-slug/hidden')).status, 404, '비공개 앱');
    const [file] =
      await target.sql`SELECT mime FROM platform.blobs WHERE hash = ${sha256(seed.openPhoto)}`;
    assert.equal(file?.mime, 'image/png');
  });

  test('비어 있지 않으면 거절한다 (미리 보기도)', async () => {
    const before = await target.rows();
    await assert.rejects(
      target.restores.preview(system, exported),
      /빈 Moida에만 복원할 수 있어요. 지금 카테고리 2개 · wiki 4개 · 세션 7개 · 앱 2개 · 글 5개 · 페이지 2개가 있어요/,
    );
    await assert.rejects(target.restore(exported), /빈 Moida에만/);
    assert.equal(await target.rows(), before);
  });

  test('다시 연결한 기기가 새 세션을 저장한다: 복원한 세션과 대화 id가 같아도 섞이지 않는다', async () => {
    const device = await target.api.connectDevice(target.owner, 'after-restore');
    const saved = await target.tool(device, 'save_session', {
      request_id: randomUUID(),
      source_session_id: seed.session,
      tool: 'claude-code',
      title: '복원 뒤 첫 세션',
      did: '다시 연결했다',
    });
    assert.equal(saved.status, 'saved');
    assert.notEqual(saved.session_id, seed.session);
    const again2 = await target.tool(device, 'save_session', {
      request_id: randomUUID(),
      source_session_id: seed.session,
      tool: 'claude-code',
      title: '복원 뒤 첫 세션',
      did: '다시 연결했고 더 했다',
    });
    assert.equal(again2.session_id, saved.session_id, '같은 대화는 판이 쌓인다');
    const [added] = await target.sql`
      SELECT revision_count FROM vault.sessions WHERE node_id = ${String(saved.session_id)}`;
    assert.equal(added?.revision_count, 2);
    const [row] =
      await target.sql`SELECT revision_count FROM vault.sessions WHERE node_id = ${seed.session}`;
    assert.equal(row?.revision_count, 1, '복원한 세션은 그대로다');
  });

  test('AI는 사람이 지운 선을 다시 만들지 못한다', async () => {
    const [src, dst] = seed.deletedEdge;
    const set = await target.submit(tidy, [
      { op: 'edge.add', payload: { src, dst, kind: 'link' } },
    ]);
    assert.equal(set.ops[0]?.status, 'rejected');
    assert.match(String(set.ops[0]?.reason), /사람이 지운/);
  });

  test('복원한 뒤에 고칠 수 있다: 새 판이 쌓이고 사람이 고친 칸은 AI가 덮지 못한다', async () => {
    const { api, owner } = target;
    const wiki = ok(await api.get(`/api/wikis/${seed.openWiki}`, owner));
    ok(
      await api.request('PUT', `/api/wikis/${seed.openWiki}`, owner, {
        title: wiki.title,
        bodyMd: `${wiki.bodyMd}\n\n더 씀`,
        version: wiki.version,
      }),
    );
    const [count] = await target.sql`
      SELECT count(*)::int AS n FROM vault.wiki_revisions WHERE wiki_id = ${seed.openWiki}`;
    assert.equal(count?.n, 2);

    const revised = await target.submit(tidy, [
      {
        op: 'wiki.revise',
        target_id: seed.openWiki,
        base_version: 2,
        payload: { title: wiki.title, body_md: 'AI가 통째로 덮음' },
      },
    ]);
    assert.equal(revised.ops[0]?.status, 'waiting', '검토로 간다');

    const post = ok(
      await api.request('PUT', `/api/posts/${seed.published}`, owner, {
        title: '공개 글',
        body: '고쳐 쓴 본문',
        tags: ['태그 하나'],
        align: 'center',
        version: 1,
      }),
    );
    assert.equal(post.version, 2);
    const [revisions] = await target.sql`
      SELECT max(seq)::int AS seq FROM blog.post_revisions WHERE post_id = ${seed.published}`;
    assert.equal(revisions?.seq, 2);
  });

  test('글 이벤트가 오면 복원한 사본의 버전을 넘어 갱신된다', async () => {
    const worker = target.api.service(OutboxWorker);
    for (let i = 0; i < 50 && (await worker.tick()) > 0; i++);
    const [mark] =
      await target.sql`SELECT post_version FROM vault.post_marks WHERE post_id = ${seed.published}`;
    assert.equal(mark?.post_version, 2);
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

  test('복원 중에는 내보내기가 끝나기를 기다린다: 절반만 복원된 모습을 보지 않는다', async () => {
    const moida = await boot('steady');
    let release = (): void => {};
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    let locked = (): void => {};
    const taken = new Promise<void>((resolve) => {
      locked = resolve;
    });
    const restoring = moida.api.service(Database).transaction(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended('platform.archive.restore', 0))`;
      locked();
      await hold;
    });
    await taken;
    let read = false;
    const reading = moida.restores.steadyRead(async () => {
      read = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(read, false);
    release();
    await restoring;
    await reading;
    assert.equal(read, true);
  });
});

describe('다른 묶음', () => {
  test('옛 백업: 사람이 고친 표시가 없으면 사람의 것으로 두고, 사진 행은 본문에서 찾는다', async () => {
    const moida = await boot('old');
    const strip = (text: string): string =>
      text
        .replace(/^(moida_origin|moida_pinned|moida_assets): .*\n/gm, '')
        .replace(/^ {2}(origin|pinned): .*\n/gm, '');
    const old = exported.map((f) =>
      f.path.endsWith('.md') || f.path.endsWith('.yml')
        ? ArchiveFile.text(f.path, strip(f.asText()))
        : f,
    );
    const report = await moida.restore(old);
    assert.ok(
      report.notes.some((n) => /어느 글에도 붙지 않은 사진 1개/.test(n)),
      report.notes.join(),
    );
    const [wiki] = await moida.sql`
      SELECT origin, pinned_sections FROM vault.wikis WHERE node_id = ${seed.aiWiki}`;
    assert.equal(wiki?.origin, 'human');
    assert.deepEqual(wiki?.pinned_sections, ['#title', '칸']);
    const [session] = await moida.sql`
      SELECT pinned_sections FROM vault.sessions WHERE node_id = ${seed.session}`;
    assert.deepEqual(session?.pinned_sections, ['#wiki']);
    const [category] = await moida.sql`SELECT origin, pinned FROM vault.categories LIMIT 1`;
    assert.deepEqual([category?.origin, category?.pinned], ['human', true]);
    const assets =
      await moida.sql`SELECT blob_hash FROM blog.assets WHERE post_id = ${seed.published}`;
    assert.deepEqual(
      assets.map((a) => a.blob_hash),
      [sha256(seed.openPhoto)],
    );
  });

  test('공개 저장소의 묶음: 글과 사진만 들어오고 글 → wiki 연결 값은 남는다', async () => {
    const moida = await boot('public');
    const open = exported.filter((f) => !f.isPrivateArea());
    const report = await moida.restore(open);
    assert.ok(report.notes.some((n) => /vault 파일이 없어요/.test(n)));
    assert.equal(report.counts.get('세션'), undefined);
    assert.equal(report.counts.get('앱'), 1, '공개 앱만');
    assert.equal(report.counts.get('글'), 1);
    assert.equal(report.counts.get('사진'), 2, '공개 글의 사진과 공개 앱의 아이콘');
    assert.equal(
      open.some((f) => f.path === 'blog/apps/hidden.yml' || f.asText().includes('비공개 앱의 글')),
      false,
    );
    const [post] =
      await moida.sql`SELECT main_wiki_id FROM blog.posts WHERE id = ${seed.published}`;
    assert.equal(post?.main_wiki_id, seed.openWiki);
    const [mark] =
      await moida.sql`SELECT main_wiki_id FROM vault.post_marks WHERE post_id = ${seed.published}`;
    assert.equal(mark?.main_wiki_id, null, 'wiki가 없으니 그래프에는 나오지 않는다');
    const after = await moida.files();
    const wanted = new Map(open.map((f) => [f.path, f.asText()]));
    for (const file of after.filter((f) => !f.isPrivateArea() && f.path.startsWith('blog/')))
      assert.equal(file.asText(), wanted.get(file.path));
  });

  test('옛 템플릿 백업은 복원이 끝나면 바로 정적 버전으로 전환된다 (서버를 다시 시작하지 않아도)', async () => {
    const moida = await boot('template');
    const old = exported.map((f) =>
      f.path === 'blog/apps/blog/code/index.html'
        ? ArchiveFile.text(f.path, '<p>{{app.name}}</p>')
        : f,
    );
    const report = await moida.restore(old);
    assert.ok(
      report.notes.includes('템플릿 앱 1개를 정적 앱으로 전환했어요'),
      report.notes.join(' / '),
    );
    const [app] = await moida.sql`
      SELECT code_seq, code_versions, code_manifest FROM blog.apps WHERE slug = 'blog'`;
    assert.deepEqual([app?.code_seq, app?.code_versions], [2, 2], '복원한 버전 1 위에 전환 버전 2');
    assert.equal((app?.code_manifest as Json | undefined)?.render, 'static');
    const versions = await moida.sql`
      SELECT v.seq, v.source FROM blog.app_code_versions v JOIN blog.apps a ON a.id = v.app_id
      WHERE a.slug = 'blog' ORDER BY v.seq`;
    assert.deepEqual(
      versions.map((v) => [v.seq, v.source]),
      [
        [1, 'restore'],
        [2, 'starter'],
      ],
      '복원한 버전은 남는다 (원칙 2)',
    );
    const screen = ok(await moida.api.get('/api/apps/site/blog/screen?path='));
    assert.equal(
      String((screen.static as Json).text).includes('{{'),
      false,
      '템플릿 글이 그대로 보이지 않는다',
    );
    const [hidden] = await moida.sql`SELECT code_seq FROM blog.apps WHERE slug = 'hidden'`;
    assert.equal(hidden?.code_seq, 1, '템플릿 글이 없는 앱은 그대로');
  });

  /** 앱이 생기기 전의 묶음: 앱 파일과 글의 moida_app이 없다 */
  const beforeApps = (files: readonly ArchiveFile[]): readonly ArchiveFile[] =>
    files
      .filter((f) => !f.path.startsWith('blog/apps/') && !f.path.startsWith('blog/pages/'))
      .map((f) =>
        f.path.startsWith('blog/posts/')
          ? ArchiveFile.text(
              f.path,
              f.asText().replace(/^moida_(app|menu|issue|issue_order): .*\n/gm, ''),
            )
          : f,
      );

  test('앱이 생기기 전의 백업: 글은 모두 기본 앱(id = 공간 id, /blog, 공개)에 들고 방문자 그래프에도 나온다', async () => {
    const moida = await boot('before_apps');
    const report = await moida.restore(beforeApps(exported));
    assert.equal(report.counts.get('앱'), 1);
    assert.ok(
      report.notes.includes('앱이 생기기 전의 백업이라 글 5개를 블로그 앱(/blog)에 넣었어요'),
      report.notes.join(),
    );
    const spaceId = await moida.spaceId;
    const apps = await moida.sql`SELECT id, kind, name, slug, visibility FROM blog.apps`;
    assert.deepEqual(
      apps.map((a) => ({ ...a })),
      [{ id: spaceId, kind: 'blog', name: '블로그', slug: 'blog', visibility: 'public' }],
    );
    const [posts] = await moida.sql`
      SELECT array_agg(DISTINCT p.app_id) AS apps, array_agg(DISTINCT m.app_id) AS marks
      FROM blog.posts p JOIN vault.post_marks m ON m.post_id = p.id`;
    assert.deepEqual([posts?.apps, posts?.marks], [[spaceId], [spaceId]]);
    const marks = await moida.sql`SELECT app_id, public, app_version FROM vault.app_marks`;
    assert.deepEqual(
      marks.map((m) => ({ ...m })),
      [{ app_id: spaceId, public: true, app_version: 1 }],
    );
    assert.ok((await moida.api.get('/api/graph/public')).text.includes('공개 글'));
    assert.ok((await moida.api.get('/api/posts')).text.includes('공개 글'));
  });

  test('앱 파일도 공개 · 링크 공개 글도 없는 묶음: 임시 글은 앱 밖에 들고 기본 앱을 만들지 않는다', async () => {
    const moida = await boot('drafts_only');
    const drafts = beforeApps(exported).filter(
      (f) => !f.path.startsWith('blog/posts/') || /^status: draft$/m.test(f.asText()),
    );
    const report = await moida.restore(drafts);
    assert.equal(report.counts.get('앱'), undefined);
    assert.equal(report.counts.get('글'), 2);
    assert.equal(
      report.notes.some((n) => /블로그 앱/.test(n)),
      false,
    );
    const [counts] = await moida.sql`
      SELECT (SELECT count(*)::int FROM blog.apps) AS apps, (SELECT count(*)::int FROM vault.app_marks) AS marks,
             (SELECT count(*)::int FROM blog.posts WHERE app_id IS NOT NULL)
           + (SELECT count(*)::int FROM vault.post_marks WHERE app_id IS NOT NULL) AS placed`;
    assert.deepEqual({ ...counts }, { apps: 0, marks: 0, placed: 0 });
  });

  test('없는 것을 가리키는 값은 빼고 알려 주고, 고정한 점 위치는 보기가 있을 때만 돌아온다', async () => {
    const moida = await boot('dangling');
    await moida.sql`
      INSERT INTO vault.graph_views (space_id, name, audience)
      VALUES (${await moida.spaceId}, '내 보기', 'owner')`;
    const missing = randomUUID();
    const graph = swap(exported, 'vault/graph.json', (t) => {
      const parsed = JSON.parse(t) as { edges: Json[]; pinned_nodes: Json[] };
      parsed.edges.push({ ...parsed.edges[0], moida_id: randomUUID(), src: missing });
      parsed.pinned_nodes = [
        { view: '내 보기', node: seed.aiWiki, x: 1.5, y: -2 },
        { view: '없는 보기', node: seed.aiWiki, x: 3, y: 4 },
      ];
      return JSON.stringify(parsed);
    });
    const files = swap(graph, pathOf(graph, seed.session), (t) =>
      t.replace(seed.openWiki, missing),
    ).filter((f) => f.path !== `assets/${sha256(seed.draftPhoto)}.png`);
    const report = await moida.restore(files);
    assert.ok(
      report.notes.some((n) => /묶음에 없는 사진 1개/.test(n)),
      report.notes.join(),
    );
    assert.ok(
      report.notes.some((n) => /고정한 점 위치 1개/.test(n)),
      report.notes.join(),
    );
    const placed = JSON.parse(
      (await moida.files()).find((f) => f.path === 'vault/graph.json')?.asText() ?? '{}',
    ) as { pinned_nodes: Json[] };
    assert.deepEqual(placed.pinned_nodes, [{ view: '내 보기', node: seed.aiWiki, x: 1.5, y: -2 }]);
    assert.ok(
      report.notes.some((n) => /끝점이 없는 선 1개/.test(n)),
      report.notes.join(),
    );
    assert.ok(
      report.notes.some((n) => /세션 1개는 도착 구역/.test(n)),
      report.notes.join(),
    );
    const [session] =
      await moida.sql`SELECT wiki_id FROM vault.sessions WHERE node_id = ${seed.session}`;
    assert.equal(session?.wiki_id, null);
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
    assert.match(
      preview.stdout,
      /들어올 내용: .*세션 7개 · 원문 3개 · 선 3개 · 앱 2개 · 앱 코드 2개 · 메뉴 6개 · 호 2개 · 글 5개 · 페이지 2개 · 사진 4개/,
    );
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

/** 플러그인의 가짜 GitHub. 서버 코드는 src 밖을 가져오지 못해 실행 중에 불러온다 (플러그인 등록과 같은 길) */
interface FakeGithub {
  isPrivate: boolean;
  start(): Promise<string>;
  stop(): Promise<void>;
  filesAt(branch: string): Map<string, string>;
}

describe('sync-github: 저장소에서 복원', () => {
  let fake: FakeGithub;
  let apiUrl: string;

  const connect = async (moida: Moida): Promise<void> => {
    const { api, owner } = moida;
    ok(await api.request('POST', '/api/plugins/sync-github/enable', owner));
    ok(
      await api.request('PUT', '/api/plugins/sync-github/settings', owner, {
        values: { repo: 'me/backup', token: 't0ken', branch: 'main', apiUrl },
      }),
    );
  };
  const run = (moida: Moida, action: string) =>
    moida.api.request('POST', `/api/plugins/sync-github/actions/${action}`, moida.owner);

  before(async () => {
    const entry = resolve(process.cwd(), '../../plugins/sync-github/server/fake-github');
    const loaded = require(entry) as { FakeGithub: new () => FakeGithub };
    fake = new loaded.FakeGithub();
    apiUrl = await fake.start();
    await connect(source);
    const pushed = ok(await run(source, 'sync-now'));
    assert.equal(pushed.ok, true, String(pushed.message));
  });
  after(() => fake.stop());

  test('빈 Moida의 동기화는 백업을 지우지 않고 복원을 가리킨다', async () => {
    const moida = await boot('plugin');
    await connect(moida);
    const backup = fake.filesAt('main');
    const refused = ok(await run(moida, 'sync-now'));
    assert.equal(refused.ok, false);
    assert.match(String(refused.message), /비어 있는 Moida라 동기화를 멈췄어요/);
    assert.match(String(refused.details), /restore-preview/);
    assert.deepEqual(fake.filesAt('main'), backup);

    const preview = ok(await run(moida, 'restore-preview'));
    assert.equal(preview.ok, true, preview.message as string);
    assert.match(
      String(preview.message),
      /세션 7개 · 원문 3개 · 선 3개 · 앱 2개 · 앱 코드 2개 · 메뉴 6개 · 호 2개 · 글 5개 · 페이지 2개 · 사진 4개/,
    );
    assert.equal(await moida.rows(), 0);

    const restored = ok(await run(moida, 'restore'));
    assert.equal(restored.ok, true, restored.message as string);
    assert.match(String(restored.details), /기기는 다시 연결/);
    assertSameFiles(await moida.files(), exported);

    const synced = ok(await run(moida, 'sync-now'));
    assert.equal(synced.message, '바뀐 것이 없어요');
    assert.deepEqual(fake.filesAt('main'), backup);

    const twice = await run(moida, 'restore');
    assert.equal(twice.status, 422);
    assert.match(twice.text, /빈 Moida에만/);
    const visitor = await moida.api.request('POST', '/api/plugins/sync-github/actions/restore');
    assert.equal(visitor.status, 403);
  });

  test('write 권한을 가진 기기도 복원하지 못한다 (주인만)', async () => {
    const moida = await boot('writer');
    await connect(moida);
    const writer = await moida.device('writer', ['write']);
    for (const action of ['restore-preview', 'restore']) {
      const res = await fetch(`${moida.api.baseUrl}/api/plugins/sync-github/actions/${action}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${writer}` },
      });
      assert.equal(res.status, 403, await res.text());
    }
    assert.equal(await moida.rows(), 0);
  });
});
