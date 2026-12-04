import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { ServerRunnerPolicy } from '../modules/account';
import { Database, OutboxWorker, ZipFile, ZipReader } from '../modules/platform';
import { ApiClient, ApiResult, TestUser } from './api-client';

// 앱 코드 (스토어 1-6, docs/스토어.md 9장): 앱마다 자기 코드 묶음을 버전으로 쌓고, 방문자 화면은 그 코드의 템플릿과 데이터로 그린다.
// task(만들기 작업) → 이벤트 → blog(앱 코드 버전)를 잇는 흐름이 있어 모듈 밖에 둔다.
// 보는 사람별: 방문자 · write 기기 · 관리자. 비공개 앱은 방문자에게 없는 앱과 같고, 관리자는 미리 보기 토큰 주소로 본다.

type Json = Record<string, unknown>;

let api: ApiClient;
let owner: TestUser;
let writer: Readonly<Record<string, string>>;
let worker: OutboxWorker;
let dir: string;
let slot: string;
let maker: Json;
/** 칸이 아닌 러너 (대화의 회차 같은 general 일) */
let runner: string;
const mark = randomUUID().slice(0, 6);

const ok = (res: { status: number; text: string; json(): unknown }, status = 200): Json => {
  assert.equal(res.status, status, res.text);
  return res.json() as Json;
};
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

async function mcp(token: string, name: string, args: Json): Promise<Json> {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  const result = res.json().result as { isError?: boolean; structuredContent?: Json };
  assert.ok(result && !result.isError, res.text);
  return result.structuredContent ?? {};
}

async function newApp(slug: string, kind = 'blog'): Promise<Json> {
  return ok(
    await api.request('POST', '/api/apps', owner, {
      requestId: randomUUID(),
      kind,
      name: `앱 ${slug}`,
      slug,
    }),
    201,
  );
}

const appOf = async (id: unknown) =>
  (ok(await api.get('/api/apps', owner)).apps as Json[]).find((a) => a.id === id) as Json;

async function publish(app: Json): Promise<Json> {
  const now = await appOf(app.id);
  return ok(
    await api.request('PATCH', `/api/apps/${app.id}`, owner, {
      version: now.version,
      visibility: 'public',
    }),
  );
}

/** 앱 화면 하나 (웹의 /<앱>/<path>가 부르는 것) */
const screen = (
  slug: string,
  path = '',
  more: Record<string, string> = {},
  as = TestUser.visitor,
) =>
  api.get(`/api/apps/site/${slug}/screen?${new URLSearchParams({ path, ...more }).toString()}`, as);

const zipOf = (files: Readonly<Record<string, string>>): Buffer => {
  const zip = new ZipFile();
  for (const [name, text] of Object.entries(files)) zip.add(name, text);
  return zip.toBuffer();
};

/** zip 올리기: 본문이 zip 파일 그대로라 fetch로 직접 보낸다 */
async function upload(
  app: Json,
  body: Buffer,
  as: TestUser | Readonly<Record<string, string>> = owner,
  type = 'application/zip',
): Promise<ApiResult> {
  const version = (await appOf(app.id)).version;
  const auth = as instanceof TestUser ? (as.header ? { cookie: as.header } : {}) : as;
  const res = await fetch(
    `${api.baseUrl}/api/apps/${app.id}/code/versions?version=${version}&note=zip`,
    { method: 'POST', headers: { 'content-type': type, ...auth }, body },
  );
  return new ApiResult(res.status, await res.text(), res.headers);
}

const code = async (app: Json) => ok(await api.get(`/api/apps/${app.id}/code`, owner));

/** 칸 러너가 이 작업을 빌린다 */
async function lease(taskId: string): Promise<void> {
  for (let round = 0; round < 20; round++) {
    const { jobs } = (await mcp(slot, 'next_jobs', {
      wait_seconds: 0,
      limit: 10,
      tools: ['claude'],
    })) as { jobs: Json[] };
    if (jobs.some((j) => (j.task as Json).id === taskId)) return;
    if (jobs.length === 0) break;
  }
  assert.fail('작업을 빌리지 못했어요');
}

/** 빌린 만들기 일이 바꾼 파일을 올리고 끝낸다 (러너가 하는 것: begin_upload → PUT → submit_result) */
async function deliver(
  taskId: string,
  files: Readonly<Record<string, string | Buffer>>,
  extra: Json = {},
): Promise<void> {
  for (const [name, text] of Object.entries(files)) {
    const bytes = Buffer.from(text);
    const ticket = await mcp(slot, 'begin_upload', {
      task_id: taskId,
      name,
      size: bytes.length,
      sha256: sha(bytes),
    });
    const res = await fetch(`${api.baseUrl}${ticket.upload_path}`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/octet-stream',
        'x-moida-upload': String(ticket.token),
      },
      body: bytes,
    });
    assert.equal(res.status, 200, await res.clone().text());
  }
  await mcp(slot, 'submit_result', {
    task_id: taskId,
    request_id: randomUUID(),
    status: 'done',
    result: { text: '고쳤어요', ...extra },
  });
  while ((await worker.tick()) > 0);
}

/** 앱 코드를 고치는 만들기 작업 하나: 맡기기 → 빌리기 → app_code_base → 바꾼 파일 올리기 → 끝내기 → 에이전트 */
async function build(
  app: Json,
  files: Readonly<Record<string, string | Buffer>>,
  extra: Json = {},
): Promise<{ taskId: string; base: Json }> {
  const task = ok(
    await api.request('POST', '/api/tasks', owner, {
      requestId: randomUUID(),
      kind: 'make',
      agentId: maker.id,
      instruction: `앱 코드 고치기 ${randomUUID()}`,
      appCode: { appId: app.id },
    }),
    201,
  );
  await lease(String(task.id));
  const base = await mcp(slot, 'app_code_base', { task_id: task.id });
  await deliver(String(task.id), files, extra);
  return { taskId: String(task.id), base };
}

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'moida-app-code-test-'));
  process.env.MOIDA_BLOBS_DIR = dir;
  process.env.MOIDA_DISK_RESERVE_GB = '0';
  api = await ApiClient.start();
  owner = await api.signIn();
  worker = api.service(OutboxWorker);
  writer = { authorization: `Bearer ${await api.writeDevice(owner, `app-code-${mark}`)}` };
  const secret = api.service(ServerRunnerPolicy).codeSecret();
  slot = String(
    ok(await api.request('POST', '/api/devices/code-runner', owner, { secret, slot: '6' })).token,
  );
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
  runner = await api.connectDevice(owner, `app-code-runner-${mark}`);
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === `app-code-runner-${mark}`) as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...(device.scopes as string[]), 'run'],
      version: device.version,
    }),
  );
  maker = ok(
    await api.request('POST', '/api/agents', owner, {
      requestId: randomUUID(),
      name: `앱 코드 담당 ${mark}`,
      tool: 'claude',
    }),
    201,
  );
  while ((await worker.tick()) > 0);
});

after(async () => {
  await api.close();
  await rm(dir, { recursive: true, force: true });
});

describe('앱 화면 (/api/apps/site/:slug)', () => {
  test('코드가 없는 공개 앱은 시작 코드(정적 앱 하나)로 그린다: index.html · 데이터 · 파일', async () => {
    const app = await publish(await newApp(`code-a-${mark}`));
    const home = ok(await screen(String(app.slug)));
    const shown = home.static as { file: string; text: string };
    assert.deepEqual(
      [home.status, home.seq, shown.file, home.redirect],
      [200, 0, 'index.html', null],
    );
    // 틀(Mustache)이 없고 app.js가 moida-data를 그린다 (2026-11-28 템플릿 앱 없앰)
    assert.ok(!shown.text.includes('{{'), shown.text);
    assert.match(shown.text, /<script src="app\.js"><\/script>/);
    // 콘솔로 돌아가는 주소는 관리자가 연 화면에만 (2026-11-25)
    assert.equal(home.console, null);
    assert.equal(
      ok(await screen(String(app.slug), '', {}, owner)).console,
      `/admin/store/${app.id}`,
    );
    const data = home.data as Json;
    assert.deepEqual([data.moida, data.isHome, data.base], [2, true, `/${app.slug}`]);
    assert.equal((data.app as Json).name, app.name);
    // 글 · 메뉴는 데이터에 없다 (moida: 2, Moida 2 S5c): 글은 앱 표의 줄이라 앱 JS가 moida.from으로 읽는다
    assert.equal(data.posts, undefined);
    assert.deepEqual(home.hosts, []);

    // 한 칸 주소는 같은 index.html의 다른 화면 이름, 두 칸 이상(t/<글> 빼고)은 missing
    const view = ok(await screen(String(app.slug), 'about'));
    assert.deepEqual(
      [view.status, (view.static as Json).file, (view.data as Json).screen],
      [200, 'index.html', 'view'],
    );
    const missing = ok(await screen(String(app.slug), 'posts/없는-글'));
    assert.equal((missing.data as Json).screen, 'missing');

    // 파일: 격리 머리글과 함께, HTML은 파일로 내보내지 않는다
    const css = await api.get(`/api/apps/site/${app.slug}/files/app.css`);
    assert.equal(css.status, 200, css.text);
    assert.match(String(css.header('content-security-policy')), /sandbox/);
    assert.match(String(css.header('content-type')), /text\/css/);
    assert.equal((await api.get(`/api/apps/site/${app.slug}/files/index.html`)).status, 404);
    const icon = await api.get(`/api/apps/site/${app.slug}/files/icon.svg`);
    assert.equal(icon.status, 200, icon.text);
    assert.match(String(icon.header('content-type')), /image\/svg\+xml/);
  });

  test('비공개 앱과 없는 앱은 같은 404. 관리자는 미리 보기 토큰 주소로 보내고, 토큰으로는 공개된 것처럼 본다', async () => {
    const app = await newApp(`code-b-${mark}`);
    const hidden = await screen(String(app.slug));
    const none = await screen(`none-${mark}`);
    assert.deepEqual([hidden.status, none.status], [404, 404]);
    assert.equal(hidden.json().message, none.json().message);
    assert.equal((await api.get(`/api/apps/site/${app.slug}/files/app.css`)).status, 404);

    const sent = ok(await screen(String(app.slug), 'about', {}, owner));
    assert.match(String(sent.redirect), new RegExp(`^/${app.slug}/~[^/]+/about$`));
    const token = String(sent.redirect).split('/')[2]?.slice(1) ?? '';
    const preview = ok(await screen(String(app.slug), '', { ticket: token }));
    assert.equal((preview.data as Json).base, `/${app.slug}/~${token}`);
    // 토큰만 가진 사람에게는 콘솔 주소를 주지 않는다
    assert.equal(preview.console, null);
    assert.equal((preview.data as Json).screen, 'home');
    // 다른 앱의 이름으로는 이 토큰이 통하지 않는다
    const other = await publish(await newApp(`code-c-${mark}`));
    assert.equal((await screen(String(other.slug), '', { ticket: token })).status, 404);
    assert.equal((await screen(String(app.slug), '', { ticket: 'x' })).status, 404);
  });
});

describe('앱 안의 화면 이름 (P1, 2026-11-20)', () => {
  test('시작 코드는 모든 앱에 하나인 정적 앱이고 (2026-11-28), /<앱>/<이름>은 첫 화면에 화면 이름을 싣는다', async () => {
    const app = await newApp(`page-p1-${mark}`, 'page');
    const starter = ok(await screen(String(app.slug), '', {}, owner));
    // 비공개 앱은 관리자를 미리 보기 토큰으로 보낸다: 시작 코드는 코드 탭에서 본다
    assert.ok(String(starter.redirect).includes('/~'));
    const files = ((await code(app)).files as Json[]).map((f) => f.name).sort();
    assert.deepEqual(files, ['app.css', 'app.js', 'icon.svg', 'index.html', 'moida.json']);

    // 비공개 앱의 새 버전은 바로 보인다. 공개한 뒤 방문자가 보는 화면은 그 주소의 파일
    const zip = { 'index.html': '<a href="about.html">소개</a>', 'about.html': '<h1>소개</h1>' };
    ok(await upload(app, zipOf(zip)), 201);
    await publish(app);
    const home = ok(await screen(String(app.slug)));
    assert.deepEqual([home.status, (home.static as Json).file], [200, 'index.html']);
    const about = ok(await screen(String(app.slug), 'about'));
    assert.deepEqual([about.status, (about.static as Json).file], [200, 'index.html']);
    assert.deepEqual([(about.data as Json).isView, (about.data as Json).view], [true, 'about']);
    assert.equal(
      (ok(await screen(String(app.slug), 'about.html')).static as Json).file,
      'about.html',
    );
    assert.equal((await screen(String(app.slug), 'none.css')).json().status, 404);
  });
});

describe('앱 코드 (/api/apps/:id/code)', () => {
  test('zip 올리기: 공개 앱의 새 버전은 확인 대기, 관리자가 공개하면 방문자에게 보인다', async () => {
    const app = await publish(await newApp(`code-f-${mark}`));
    const files = {
      'index.html':
        '<!doctype html><title>{{app.name}}</title><p>{{#posts}}{{title}}{{/posts}}</p>',
      'style.css': 'p{color:red}',
      'moida.json': JSON.stringify({ moida: 1, hosts: ['fonts.googleapis.com'] }),
    };
    // 지도 회사의 스크립트는 바깥 주소에 받지 않는다: 지도는 moida.map (2026-11-25)
    const kakao = await upload(
      app,
      zipOf({ ...files, 'moida.json': JSON.stringify({ moida: 1, hosts: ['dapi.kakao.com'] }) }),
    );
    assert.equal(kakao.status, 422, kakao.text);
    assert.match(kakao.text, /moida\.map/);
    const state = ok(await upload(app, zipOf(files)), 201);
    assert.deepEqual([state.current, state.pending, state.latest], [null, 1, 1]);
    // 방문자는 아직 시작 코드
    assert.equal(ok(await screen(String(app.slug))).seq, 0);
    const notices = ok(await api.get('/api/notifications', owner)).notifications as Json[];
    assert.ok(
      notices.some((n) => String(n.title).startsWith('앱 코드 확인') && n.read === false),
      JSON.stringify(notices.slice(0, 3)),
    );

    // 미리 보기 토큰은 그 버전에 묶인다
    const { url } = ok(
      await api.request('POST', `/api/apps/${app.id}/code/preview`, owner, { seq: 1 }),
    );
    const token = String(url).split('/')[2]?.slice(1) ?? '';
    const preview = ok(await screen(String(app.slug), '', { ticket: token }));
    assert.deepEqual([preview.seq, preview.hosts], [1, ['fonts.googleapis.com']]);

    const changes = ok(await api.get(`/api/apps/${app.id}/code/versions/1/changes`, owner));
    assert.deepEqual(changes.hostsAdded, ['fonts.googleapis.com']);
    assert.ok((changes.removed as string[]).includes('app.js'), JSON.stringify(changes));
    assert.ok((changes.changed as string[]).includes('moida.json'), JSON.stringify(changes));

    const shown = ok(
      await api.request('POST', `/api/apps/${app.id}/code/current`, owner, {
        version: (await appOf(app.id)).version,
        seq: 1,
      }),
    );
    assert.deepEqual([shown.current, shown.pending], [1, null]);
    const live = ok(await screen(String(app.slug)));
    assert.deepEqual(
      [live.seq, (live.static as Json).file, live.hosts],
      [1, 'index.html', ['fonts.googleapis.com']],
    );
    // 앱 안의 다른 화면 이름도 같은 index.html이다 (데이터가 그 화면 이름)
    assert.equal((ok(await screen(String(app.slug), 'about')).static as Json).file, 'index.html');
    // 확인 알림은 읽음으로
    const after = ok(await api.get('/api/notifications', owner)).notifications as Json[];
    assert.ok(
      after
        .filter((n) => String(n.title).startsWith(`앱 코드 확인 · ${app.name}`))
        .every((n) => n.read === true),
    );

    // zip 받기: 그 버전의 파일 그대로
    const res = await fetch(`${api.baseUrl}/api/apps/${app.id}/code/versions/1/zip`, {
      headers: { cookie: owner.header },
    });
    assert.equal(res.status, 200);
    const names = [...ZipReader.read(Buffer.from(await res.arrayBuffer())).keys()].sort();
    assert.deepEqual(names, ['index.html', 'moida.json', 'style.css']);
  });

  test('비공개 앱의 새 버전은 바로 보이는 버전이 된다. 시작 코드로 되돌리기도 새 버전', async () => {
    const app = await newApp(`code-g-${mark}`, 'magazine');
    const state = ok(await upload(app, zipOf({ 'index.html': '<p>v1</p>' })), 201);
    assert.deepEqual([state.current, state.pending], [1, null]);
    const reset = ok(
      await api.request('POST', `/api/apps/${app.id}/code/starter`, owner, {
        version: (await appOf(app.id)).version,
      }),
    );
    assert.deepEqual([reset.current, reset.latest], [2, 2]);
    const detail = await code(app);
    assert.deepEqual(
      (detail.versions as Json[]).map((v) => v.source),
      ['starter', 'upload'],
    );
    assert.ok((detail.files as Json[]).some((f) => f.name === 'app.js'));
  });

  test('시작 화면 intro (소개 페이지): 어느 앱에나 새 버전 하나로 (모르는 이름은 422)', async () => {
    const page = await newApp(`code-intro-${mark}`, 'page');
    const made = ok(
      await api.request('POST', `/api/apps/${page.id}/code/starter`, owner, {
        version: (await appOf(page.id)).version,
        template: 'intro',
      }),
    );
    assert.deepEqual([made.current, made.latest], [1, 1]);
    const names = ((await code(page)).files as Json[]).map((f) => f.name).sort();
    assert.deepEqual(names, ['icon.svg', 'index.html', 'moida.json']);
    const wrong = await api.request('POST', `/api/apps/${page.id}/code/starter`, owner, {
      version: (await appOf(page.id)).version,
      template: 'nope',
    });
    assert.equal(wrong.status, 422, wrong.text);
    const blog = await newApp(`code-intro-b-${mark}`);
    const other = await api.request('POST', `/api/apps/${blog.id}/code/starter`, owner, {
      version: (await appOf(blog.id)).version,
      template: 'intro',
    });
    assert.equal(other.status, 200, other.text);
  });

  // Moida 2 S5b (블로그 → 앱): 블로그 시작 앱은 글 표 posts를 선언하고, 방문자는 공개한 글만 로그인 없이 읽는다 (격리된 /<앱> 화면)
  test('시작 화면 blog: 글 표(공개 · 기록 · RSS)가 생기고, 에이전트의 임시 글은 공개해야 방문자 읽기 · RSS에 나온다', async () => {
    const app = await newApp(`code-blog-${mark}`);
    ok(
      await api.request('POST', `/api/apps/${app.id}/code/starter`, owner, {
        version: (await appOf(app.id)).version,
        template: 'blog',
      }),
    );
    while ((await worker.tick()) > 0);
    const names = ((await code(app)).files as Json[]).map((f) => f.name).sort();
    assert.deepEqual(names, ['app.css', 'app.js', 'icon.svg', 'index.html', 'moida.json']);
    const { tables } = ok(await api.get(`/api/community/admin/${app.id}/data`, owner)) as {
      tables: Json[];
    };
    assert.deepEqual(
      tables.map((t) => [t.name, t.publish, t.history, (t.feed as Json | null)?.path]),
      [['posts', true, true, '?id={id}']],
    );
    await publish(app);
    const shown = ok(await api.get(`/api/apps/by-slug/code-blog-${mark}`));
    assert.equal(shown.id, app.id, '방문자의 앱에도 id (웹이 앱 표를 이 id로 묻는다)');
    const writer = await api.writeDevice(owner, `blog-writer-${mark}`);
    const saved = await mcp(writer, 'app_row_save', {
      request_id: randomUUID(),
      app_id: app.id,
      table: 'posts',
      values: { title: '첫 글', summary: '요약', body: '# 제목\n\n본문' },
    });
    const rows = (who = TestUser.visitor) =>
      api.request('GET', `/api/community/rows/${app.id}/posts?order=published_at.desc`, who);
    assert.deepEqual(ok(await rows()).rows, [], '임시 글은 방문자에게 없다');
    assert.equal(
      (
        await api.request(
          'PATCH',
          `/api/community/admin/${app.id}/data/posts/${saved.row_id}/status`,
          owner,
          {
            status: 'published',
          },
        )
      ).status,
      204,
    );
    const visible = ok(await rows()).rows as Json[];
    assert.deepEqual(
      visible.map((r) => [r.title, r.status, 'owner' in r]),
      [['첫 글', 'published', false]],
    );
    const one = ok(
      await api.request(
        'GET',
        `/api/community/rows/${app.id}/posts?id=eq.${saved.row_id}`,
        TestUser.visitor,
      ),
    );
    assert.equal((one.rows as Json[]).length, 1);
    assert.equal(
      (await api.request('GET', `/api/community/rows/${app.id}/nope`, TestUser.visitor)).status,
      404,
    );
    const screenData = ok(await screen(`code-blog-${mark}`)).data as Json;
    assert.match(
      String((screenData.app as Json).rssUrl),
      /\/rss\.xml$/,
      'feed 표가 있으면 RSS 주소',
    );
    const feed = ok(await api.get(`/api/community/feed/${app.id}`));
    assert.equal((feed.items as Json[])[0]?.path, `?id=${saved.row_id}`);
  });

  // S5 남은 일: 매거진 시작 앱도 표 선언만으로 선다. 호(issues)가 RSS를 내고 글(posts)은 issue 칸으로 호를 가리킨다
  test('시작 화면 magazine: 호 표(공개 · 기록 · RSS)와 글 표가 생기고, 방문자는 공개한 호의 공개한 글만 읽는다', async () => {
    const app = await newApp(`code-mag-${mark}`);
    ok(
      await api.request('POST', `/api/apps/${app.id}/code/starter`, owner, {
        version: (await appOf(app.id)).version,
        template: 'magazine',
      }),
    );
    while ((await worker.tick()) > 0);
    const { tables } = ok(await api.get(`/api/community/admin/${app.id}/data`, owner)) as {
      tables: Json[];
    };
    assert.deepEqual(
      tables
        .map((t) => [t.name, t.publish, t.history, (t.feed as Json | null)?.path ?? null])
        .sort(),
      [
        ['issues', true, true, '?issue={id}'],
        ['posts', true, true, null],
      ],
    );
    const add = async (table: string, row: Json) => {
      ok(
        await api.request('POST', `/api/community/admin/${app.id}/data/${table}`, owner, {
          rows: [row],
        }),
        201,
      );
      const all = ok(await api.get(`/api/community/admin/${app.id}/data/${table}`, owner))
        .rows as Json[];
      const id = String(all.find((r) => r.title === row.title)?.id);
      const set = await api.request(
        'PATCH',
        `/api/community/admin/${app.id}/data/${table}/${id}/status`,
        owner,
        { status: 'published' },
      );
      assert.equal(set.status, 204, set.text);
      return id;
    };
    const issue = await add('issues', { number: 1, title: '창간호', summary: '첫 호' });
    await add('posts', { issue, position: 1, title: '여는 글', body: '본문' });
    ok(
      await api.request('POST', `/api/community/admin/${app.id}/data/posts`, owner, {
        rows: [{ issue, position: 2, title: '임시 글', body: 'x' }],
      }),
      201,
    );
    await publish(app);
    const posts = ok(
      await api.request(
        'GET',
        `/api/community/rows/${app.id}/posts?issue=eq.${issue}&order=position.asc`,
        TestUser.visitor,
      ),
    ).rows as Json[];
    assert.deepEqual(
      posts.map((r) => r.title),
      ['여는 글'],
      '임시 글은 방문자에게 없다',
    );
    const feed = ok(await api.get(`/api/community/feed/${app.id}`));
    assert.equal((feed.items as Json[])[0]?.path, `?issue=${issue}`);
  });

  // S5 남은 일: 비공개 앱의 미리 보기 주소(/<앱>/~<토큰>/_/rows)도 앱 표를 읽는다. 방문자와 같은 눈이라 임시 줄은 없다
  test('미리 보기 토큰으로 비공개 앱의 표를 읽는다: 공개한 줄만, 틀린 토큰 · 다른 앱의 표는 404', async () => {
    const app = await newApp(`code-pv-${mark}`);
    ok(
      await api.request('POST', `/api/apps/${app.id}/code/starter`, owner, {
        version: (await appOf(app.id)).version,
        template: 'blog',
      }),
    );
    while ((await worker.tick()) > 0);
    const sent = ok(await screen(String(app.slug), '', {}, owner));
    const token = String(sent.redirect).split('/')[2]?.slice(1) ?? '';
    ok(
      await api.request('POST', `/api/community/admin/${app.id}/data/posts`, owner, {
        rows: [{ title: '임시', body: 'x' }],
      }),
      201,
    );
    const preview = (t: string) =>
      api.request('GET', `/api/community/rows/preview/${t}/posts`, TestUser.visitor);
    assert.deepEqual(ok(await preview(token)).rows, [], '임시 줄은 미리 보기에도 없다');
    const all = ok(await api.get(`/api/community/admin/${app.id}/data/posts`, owner));
    const rowId = String((all.rows as Json[])[0]?.id);
    ok(
      await api.request(
        'PATCH',
        `/api/community/admin/${app.id}/data/posts/${rowId}/status`,
        owner,
        { status: 'published' },
      ),
      204,
    );
    assert.equal((ok(await preview(token)).rows as Json[]).length, 1);
    assert.equal(
      (await api.request('GET', `/api/community/rows/${app.id}/posts`, TestUser.visitor)).status,
      404,
      '비공개 앱은 토큰 없이 읽지 못한다',
    );
    assert.equal((await preview('x')).status, 404);
    assert.equal(
      (await api.request('GET', `/api/community/rows/preview/${token}/nope`, TestUser.visitor))
        .status,
      404,
    );
  });

  test('누구나 읽는 표가 아니면 방문자 읽기는 없는 표다 (회원 · 관리자 규칙의 표)', async () => {
    const app = await newApp(`code-rows-${mark}`, 'page');
    ok(
      await upload(
        app,
        zipOf({
          'index.html': 'x',
          'moida.json': JSON.stringify({
            tables: { notes: { columns: { text: 'text' }, read: 'admin', write: 'admin' } },
          }),
        }),
      ),
      201,
    );
    while ((await worker.tick()) > 0);
    await publish(app);
    assert.equal(
      (await api.request('GET', `/api/community/rows/${app.id}/notes`, TestUser.visitor)).status,
      404,
    );
  });

  test('묶음 규칙: zip 아님 415, 폴더 · index.html 없음 · 틀린 바깥 주소 422. 폴더 하나로 감싼 zip은 벗긴다', async () => {
    const app = await newApp(`code-h-${mark}`);
    assert.equal((await upload(app, Buffer.from('nope'), owner)).status, 415);
    const nested = await upload(app, zipOf({ 'a/index.html': 'x', 'b/style.css': 'y' }));
    assert.equal(nested.status, 422, nested.text);
    assert.equal((await upload(app, zipOf({ 'style.css': 'y' }))).status, 422);
    for (const hosts of [['*.example.com'], ['127.0.0.1'], ['example.com:443']]) {
      const res = await upload(
        app,
        zipOf({ 'index.html': 'x', 'moida.json': JSON.stringify({ hosts }) }),
      );
      assert.equal(res.status, 422, `${hosts} ${res.text}`);
    }
    const wrapped = ok(
      await upload(app, zipOf({ 'site/index.html': 'x', 'site/__MACOSX/._x': 'y' })),
      201,
    );
    assert.equal(wrapped.latest, 1);
    // 앱 코드 규칙 (스토어 15장, packages/app-rules/app-check.cjs): 오류는 422와 어긋난 곳 목록, 경고는 막지 않는다
    const ruled = await upload(
      app,
      zipOf({
        'index.html': '<img src="/logo.png"><script src="https://cdn.example.com/a.js"></script>',
        'app.js': "fetch('/api/posts')",
      }),
    );
    assert.equal(ruled.status, 422, ruled.text);
    const body = ruled.json() as { code: string; problems: string[] };
    assert.equal(body.code, 'rule_violation');
    assert.deepEqual(
      body.problems.map((p) => /\[([\w-]+)\]$/.exec(p)?.[1]),
      ['relative', 'host', 'server-api'],
    );
    const warned = ok(await upload(app, zipOf({ 'index.html': '<img src="logo.png">' })), 201);
    assert.equal(warned.latest, 2);
  });

  test('관리자만: 방문자 · write 기기는 읽지도 올리지도 공개하지도 못한다', async () => {
    const app = await newApp(`code-i-${mark}`);
    assert.equal((await api.get(`/api/apps/${app.id}/code`)).status, 403);
    assert.equal(
      (await api.request('GET', `/api/apps/${app.id}/code`, TestUser.visitor, undefined, writer))
        .status,
      403,
    );
    assert.equal((await upload(app, zipOf({ 'index.html': 'x' }), writer)).status, 403);
    const show = await api.request(
      'POST',
      `/api/apps/${app.id}/code/current`,
      TestUser.visitor,
      { version: 1, seq: 1 },
      writer,
    );
    assert.equal(show.status, 403);
  });
});

// 정적 앱 (스토어 9.13, 2026-11-21 "템플릿 없는 자유로운 앱"): moida.json에 "render": "static"이면 템플릿을 거치지 않고
// 묶음의 파일을 그대로 내보낸다. 폴더가 든 이름 · 앱 안의 화면 전환(없는 주소 → index.html). 어느 종류의 앱이든 (2026-11-25 A4)
describe('정적 앱 ("render": "static")', () => {
  const STATIC = JSON.stringify({ moida: 1, render: 'static' });
  const site = {
    'index.html': '<html><head><title>지도</title></head><body><div id="app"></div></body></html>',
    'assets/app.js': 'console.log("app")',
    'assets/img/pin.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
    'about/index.html': '<html><head></head><body>소개</body></html>',
    'design.md': '# 디자인 문서: 지도\n## 참고한 곳\n- https://maps.example/',
    'moida.json': STATIC,
  };

  test('폴더가 든 묶음을 그대로 내보낸다: 주소 → 파일, 폴더는 그 안의 index.html, 없는 화면 주소는 첫 화면', async () => {
    const app = await newApp(`static-a-${mark}`, 'page');
    const made = ok(await upload(app, zipOf(site)), 201);
    assert.equal(made.latest, 1);
    await publish(app);
    const slug = `static-a-${mark}`;
    const at = async (path: string) => ok(await screen(slug, path)) as Json;

    const home = await at('');
    assert.deepEqual([home.status, home.seq, home.redirect], [200, 1, null]);
    assert.deepEqual(home.static, { file: 'index.html', text: site['index.html'] });
    assert.equal(((home.data as Json).app as Json).kind, 'page');
    assert.equal((home.data as Json).base, `/${slug}`);
    assert.equal(home.templates, undefined, '템플릿을 싣지 않는다');

    assert.deepEqual((await at('assets/app.js')).static, { file: 'assets/app.js', text: null });
    assert.deepEqual((await at('about')).static, {
      file: 'about/index.html',
      text: site['about/index.html'],
    });
    assert.deepEqual(
      ((await at('places/3')).static as Json).file,
      'index.html',
      '확장자 없는 없는 주소는 첫 화면 (앱 안의 화면 전환)',
    );
    // 데이터는 그 주소의 것 (2026-11-25 스토어 14 A3): 첫 화면은 home, 페이지 앱의 다른 주소는 view, 앱 JS가 맡는 깊은 주소는 missing
    assert.equal((home.data as Json).screen, 'home');
    assert.equal(((await at('about')).data as Json).screen, 'view');
    assert.equal(((await at('places/3')).data as Json).screen, 'missing');
    const missing = await at('assets/none.png');
    assert.deepEqual([missing.status, (missing.static as Json).file], [404, null]);

    const js = await api.get(`/api/apps/site/${slug}/files/assets/app.js`);
    assert.equal(js.status, 200, js.text);
    assert.equal(js.text, site['assets/app.js']);
    assert.match(js.header('content-type') ?? '', /javascript/);
    assert.equal(
      js.header('access-control-allow-origin'),
      '*',
      '격리된 화면이 모듈 스크립트로 읽는다',
    );
    assert.match(js.header('content-security-policy') ?? '', /sandbox/);
    assert.equal((await api.get(`/api/apps/site/${slug}/files/assets/img/pin.svg`)).status, 200);
    for (const path of ['index.html', 'about/index.html', 'assets/.env', 'assets/none.js'])
      assert.equal((await api.get(`/api/apps/site/${slug}/files/${path}`)).status, 404, path);
    // 디자인 문서는 에이전트의 것이라 방문자에게 내보내지 않는다 (2026-11-25): 파일로도 화면으로도
    assert.equal((await api.get(`/api/apps/site/${slug}/files/design.md`)).status, 404);
    assert.deepEqual(
      [(await at('design.md')).status, ((await at('design.md')).static as Json).file],
      [404, null],
    );

    const detail = await code(app);
    assert.deepEqual((detail.files as Json[]).map((f) => f.name).sort(), Object.keys(site).sort());
    const zip = await fetch(`${api.baseUrl}/api/apps/${app.id}/code/versions/1/zip`, {
      headers: { cookie: owner.header ?? '' },
    });
    const names = [...ZipReader.read(Buffer.from(await zip.arrayBuffer()))].map(([name]) => name);
    assert.ok(names.includes('assets/img/pin.svg'), names.join());
  });

  test('규칙: 모든 앱이 정적 앱이다 (render가 없어도), 템플릿 · 모르는 render · 너무 깊은 폴더 · 숨김 파일은 422', async () => {
    const blog = await newApp(`static-b-${mark}`);
    const onBlog = await upload(blog, zipOf({ 'index.html': 'x', 'moida.json': STATIC }));
    assert.equal(onBlog.status, 201, onBlog.text);
    const page = await newApp(`static-c-${mark}`, 'page');
    const folders = await upload(
      page,
      zipOf({ 'index.html': 'x', 'assets/app.js': 'y', 'z.css': '' }),
    );
    assert.equal(folders.status, 201, folders.text);
    // 템플릿 앱은 없어졌다 (2026-11-28): 새 버전 · zip · AI 작업 · 배포 모두 422
    const templated = await upload(
      page,
      zipOf({ 'index.html': '{{app.name}}', 'moida.json': JSON.stringify({ render: 'template' }) }),
    );
    assert.equal(templated.status, 422, templated.text);
    assert.match(templated.text, /템플릿 앱은 없어졌어요/);
    const bad: Record<string, string>[] = [
      { 'index.html': 'x', 'moida.json': JSON.stringify({ render: 'server' }) },
      { 'index.html': 'x', 'a/b/c/d/e/f/g.js': 'y', 'moida.json': STATIC },
      { 'index.html': 'x', 'assets/.secret': 'y', 'moida.json': STATIC },
    ];
    for (const files of bad) {
      const res = await upload(page, zipOf(files));
      assert.equal(res.status, 422, `${Object.keys(files).join()} ${res.text}`);
    }
    assert.equal((await code(page)).latest, 1, '거절한 묶음은 버전이 되지 않는다');
  });

  test('모듈 설정은 들어 있는 플러그인의 설정 칸과 맞아야 한다 (2026-11-29): 모르는 칸은 422, 없는 플러그인은 보지 않는다', async () => {
    const app = await newApp(`modules-${mark}`, 'page');
    const manifest = (modules: Json) => JSON.stringify({ render: 'static', modules });
    const fine = await upload(
      app,
      zipOf({ 'index.html': 'x', 'moida.json': manifest({ email: {} }) }),
    );
    assert.equal(fine.status, 201, fine.text);
    const unknown = await upload(
      app,
      zipOf({ 'index.html': 'x', 'moida.json': manifest({ email: { sendAs: 'me' } }) }),
    );
    assert.equal(unknown.status, 422, unknown.text);
    assert.match(unknown.text, /email\.sendAs: 플러그인에 없는 설정 칸이에요/);
    const absent = await upload(
      app,
      zipOf({ 'index.html': 'x', 'moida.json': manifest({ 'not-installed': { any: 1 } }) }),
    );
    assert.equal(absent.status, 201, '들어 있지 않은 플러그인은 콘솔이 "없는 플러그인"으로 보인다');
    assert.equal((await code(app)).latest, 2, '거절한 묶음은 버전이 되지 않는다');
  });

  test('AI의 결과물에 app.zip이 있으면 그 안이 묶음 전체다 (폴더가 있는 빌드 결과)', async () => {
    const app = await newApp(`static-d-${mark}`, 'page');
    const { taskId } = await build(app, { 'app.zip': zipOf({ ...site, 'dist.txt': 'built' }) });
    const detail = await code(app);
    assert.deepEqual([detail.current, detail.latest], [1, 1]);
    const [version] = detail.versions as Json[];
    assert.deepEqual([version?.source, version?.taskId], ['task', taskId]);
    const names = (detail.files as Json[]).map((f) => f.name);
    assert.ok(names.includes('assets/app.js') && names.includes('dist.txt'), names.join());
    assert.ok(
      !names.includes('app.zip') && !names.includes('app.css'),
      '시작 코드 위에 얹지 않는다',
    );

    // 다음 버전: zip에 없는 글 파일은 사라지고, AI가 내용을 받지 못한 파일(그림)은 남는다
    ok(await upload(app, zipOf({ ...site, 'dist.txt': 'built', 'assets/photo.png': 'PNG' })), 201);
    await build(app, { 'app.zip': zipOf({ ...site, 'assets/app.js': 'console.log(2)' }) });
    const next = ((await code(app)).files as Json[]).map((f) => f.name);
    assert.ok(next.includes('assets/photo.png'), `받지 못한 파일은 남는다: ${next.join()}`);
    assert.ok(!next.includes('dist.txt'), `zip에 없는 글 파일은 사라진다: ${next.join()}`);

    // 블로그 앱도 정적 묶음이 버전이 된다 (2026-11-25 A4)
    const blog = await newApp(`static-e-${mark}`);
    await build(blog, { 'app.zip': zipOf(site) });
    assert.equal((await code(blog)).latest, 1);
  });
});

describe('배포 도구 (MCP app_code_upload → PUT …/code/versions, 스토어 12.5)', () => {
  const site = {
    'index.html': '<html><head></head><body>배포</body></html>',
    'assets/app.js': 'console.log(1)',
    'moida.json': JSON.stringify({ moida: 1, render: 'static' }),
  };
  const token = () => (writer.authorization ?? '').replace('Bearer ', '');
  const begin = (bearer: string, slug: string, zip: Buffer, note?: string) =>
    mcp(bearer, 'app_code_upload', {
      app: slug,
      size: zip.length,
      sha256: sha(zip),
      ...(note ? { note } : {}),
    });
  /** 받은 표로 묶음을 낸다 (로그인 없이) */
  const put = async (ticket: Json, zip: Buffer, path = String(ticket.upload_path)) => {
    const res = await fetch(`${api.baseUrl}${path}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/zip', [String(ticket.header)]: String(ticket.token) },
      body: new Uint8Array(zip),
    });
    return { status: res.status, text: await res.text() };
  };

  test('write 기기가 표를 받아 묶음을 올린다: 비공개 앱은 바로 보이고, 공개 앱은 확인 대기', async () => {
    const slug = `deploy-a-${mark}`;
    const app = await newApp(slug, 'page');
    const zip = zipOf(site);
    const ticket = await begin(token(), slug, zip);
    assert.equal(ticket.upload_path, `/api/apps/${app.id}/code/versions`);
    assert.equal(ticket.header, 'x-moida-deploy');
    const first = await put(ticket, zip);
    assert.equal(first.status, 200, first.text);
    const state = JSON.parse(first.text) as Json;
    assert.deepEqual([state.current, state.pending, state.latest], [1, null, 1]);
    const versions = (await code(app)).versions as Json[];
    assert.deepEqual([versions[0]?.source, versions[0]?.note], ['upload', '배포']);

    // 같은 표는 다시 쓸 수 없다: 그사이 버전이 생겼다
    assert.equal((await put(ticket, zip)).status, 409);

    await publish(app);
    const second = zipOf({ ...site, 'index.html': '<html><head></head><body>둘째</body></html>' });
    const next = await put(await begin(token(), slug, second, '둘째 배포'), second);
    assert.equal(next.status, 200, next.text);
    const held = JSON.parse(next.text) as Json;
    assert.deepEqual([held.current, held.pending, held.latest], [1, 2, 2]);
    const shown = ok(await screen(slug, '')) as Json;
    assert.equal(
      (shown.static as Json).text,
      site['index.html'],
      '공개 앱은 관리자가 공개해야 바뀐다',
    );
  });

  test('표 없이 · 다른 묶음 · 다른 앱 · 틀린 묶음은 거절한다', async () => {
    const slug = `deploy-b-${mark}`;
    const app = await newApp(slug, 'page');
    const other = await newApp(`deploy-b2-${mark}`, 'page');
    const zip = zipOf(site);
    const ticket = await begin(token(), slug, zip);

    assert.equal((await put({ ...ticket, token: '' }, zip)).status, 403, '표 없이');
    assert.equal((await put({ ...ticket, token: 'x.y.z' }, zip)).status, 403, '틀린 표');
    const changed = zipOf({ ...site, 'assets/app.js': 'console.log(2)' });
    assert.equal((await put(ticket, changed)).status, 403, '표와 다른 묶음');
    assert.equal(
      (await put(ticket, zip, `/api/apps/${other.id}/code/versions`)).status,
      403,
      '다른 앱에는 쓸 수 없다',
    );
    const bad = zipOf({ 'a.txt': 'x' });
    const refused = await put(await begin(token(), slug, bad), bad);
    assert.equal(refused.status, 422, refused.text);
    assert.equal(((await code(app)).versions as Json[]).length, 0, '쌓인 버전이 없다');

    const call = async (bearer: string, args: Json) => {
      const res = await api.mcp(bearer, 'tools/call', { name: 'app_code_upload', arguments: args });
      return (res.json().result as { isError?: boolean } | undefined)?.isError;
    };
    const args = { size: zip.length, sha256: sha(zip) };
    assert.equal(await call(token(), { ...args, app: `none-${mark}` }), true, '없는 앱');
    assert.equal(await call(token(), { ...args, app: slug, size: 0 }), true, '빈 묶음');
    const plain = await api.connectDevice(owner, `deploy-plain-${mark}`);
    assert.notEqual(await call(plain, { ...args, app: slug }), false, 'write 없는 기기');
    assert.equal((await call(plain, { ...args, app: slug })) ?? true, true);
  });

  test('배포 기기(scope=deploy)는 쓰기만 받아 이 도구를 쓴다', async () => {
    const slug = `deploy-c-${mark}`;
    await newApp(slug, 'page');
    const deployer = await api.connectDevice(owner, `deployer-${mark}`, 'deploy');
    const zip = zipOf(site);
    const made = await put(await begin(deployer, slug, zip), zip);
    assert.equal(made.status, 200, made.text);
    assert.equal((JSON.parse(made.text) as Json).latest, 1);
  });
});

describe('AI로 고치기 (payload.appCode → task.app_code.built)', () => {
  test('러너는 시작 코드를 받고, 바꾼 파일만 낸 결과가 그 위에 얹힌 새 버전이 된다', async () => {
    const app = await publish(await newApp(`code-j-${mark}`));
    const { base, taskId } = await build(app, { 'app.css': 'body{background:#f7f3ec}' });
    assert.deepEqual([base.app_id, base.seq], [app.id, 0]);
    const names = (base.files as Json[]).map((f) => f.name);
    assert.ok(names.includes('index.html') && names.includes('app.js'), names.join());
    assert.ok((base.files as Json[]).every((f) => typeof f.text === 'string'));
    // 켜진 플러그인이 moida.js에 주는 것 (2026-11-28): 플러그인 이름과 이름들
    assert.ok(Array.isArray(base.library));
    for (const l of base.library as Json[])
      assert.ok(typeof l.plugin === 'string' && Array.isArray(l.provides), JSON.stringify(l));

    const detail = await code(app);
    assert.deepEqual([detail.current, detail.pending], [null, 1]);
    const [version] = detail.versions as Json[];
    assert.deepEqual([version?.source, version?.taskId], ['task', taskId]);
    const changes = ok(await api.get(`/api/apps/${app.id}/code/versions/1/changes`, owner));
    assert.deepEqual([changes.added, changes.changed, changes.removed], [[], ['app.css'], []]);
    const task = ok(await api.get(`/api/tasks/${taskId}`, owner));
    assert.deepEqual(task.appCode, { appId: app.id });
    // 같은 이벤트를 다시 받아도 버전은 하나
    assert.equal(await api.unprocessed('task.app_code.built'), 0);
  });

  test('앱 QA (2026-11-29, 스토어 16장): 러너가 보낸 result.qa가 그 버전에 남고, 관리자만 코드 탭에서 본다', async () => {
    const qa = {
      status: 'passed',
      summary: '기능 1/1 통과',
      features: [
        {
          id: 'pay',
          name: '포인트 차감',
          who: 'member',
          data: 'spend 함수 (points 쓰기)',
          result: 'passed',
          detail: '',
        },
      ],
      files: {
        summary: '추가 0 · 바뀜 1 · 삭제 0',
        added: [],
        changed: ['app.css'],
        removed: [],
        unexpected: [],
      },
      findings: [],
      tables: [{ name: 'points', read: 'owner', write: 'admin' }],
    };
    const app = await newApp(`code-qa-${mark}`);
    await build(app, { 'app.css': 'body{color:#111}' }, { qa });
    const [version] = (await code(app)).versions as Json[];
    assert.deepEqual(version?.qa, qa);
    // 방문자 · write 기기는 코드 탭을 읽지 못한다 (QA도 그 안에만 있다)
    assert.equal((await api.get(`/api/apps/${app.id}/code`)).status, 403);
    const device = await api.request(
      'GET',
      `/api/apps/${app.id}/code`,
      TestUser.visitor,
      undefined,
      writer,
    );
    assert.equal(device.status, 403);
    // 모양이 틀린 QA는 submit_result에서 거절한다 (기능 31개)
    const many = {
      ...qa,
      features: Array.from({ length: 31 }, (_, i) => ({ ...qa.features[0], id: `f${i}` })),
    };
    const task = ok(
      await api.request('POST', '/api/tasks', owner, {
        requestId: randomUUID(),
        kind: 'make',
        agentId: maker.id,
        instruction: `앱 코드 QA ${randomUUID()}`,
        appCode: { appId: app.id },
      }),
      201,
    );
    await lease(String(task.id));
    await assert.rejects(
      mcp(slot, 'submit_result', {
        task_id: task.id,
        request_id: randomUUID(),
        status: 'done',
        result: { text: '고쳤어요', qa: many },
      }),
      /features/,
    );
    await mcp(slot, 'submit_result', {
      task_id: task.id,
      request_id: randomUUID(),
      status: 'failed',
      error: 'QA 모양 테스트',
    });
  });

  test('앱 코드 주문은 만들기 일에만, 한 앱에 한 번에 하나', async () => {
    const app = await newApp(`code-k-${mark}`);
    const wrong = await api.request('POST', '/api/tasks', owner, {
      requestId: randomUUID(),
      kind: 'write',
      instruction: '글',
      appCode: { appId: app.id },
    });
    assert.equal(wrong.status, 422, wrong.text);
    const make = (requestId: string) =>
      api.request('POST', '/api/tasks', owner, {
        requestId,
        kind: 'make',
        agentId: maker.id,
        instruction: '앱 코드',
        appCode: { appId: app.id },
      });
    ok(await make(randomUUID()), 201);
    assert.equal((await make(randomUUID())).status, 409);
  });
});

describe('대화에서 맡기기 (스토어 1-6b)', () => {
  /** 칸이 아닌 러너가 이 대화의 회차를 빌린다 */
  async function turnOf(chatId: unknown): Promise<Json> {
    const { jobs } = (await mcp(runner, 'next_jobs', { limit: 5, tools: ['claude'] })) as {
      jobs: Json[];
    };
    const job = jobs.find(
      (j) =>
        ((j.task as Json).payload as Json | null)?.chat !== undefined &&
        (((j.task as Json).payload as Json).chat as Json).chatId === chatId,
    );
    assert.ok(job, '대화의 회차를 빌리지 못했어요');
    return job;
  }
  const finish = (job: Json) =>
    mcp(runner, 'submit_result', {
      task_id: (job.task as Json).id,
      request_id: randomUUID(),
      status: 'done',
      result: { text: '맡긴 일이 끝났어요' },
    });
  const drain = async () => {
    for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
  };
  const lead = async () => ok(await api.get('/api/agents/lead', owner)).lead as Json;
  const editLead = async (body: Json) =>
    ok(
      await api.request('PATCH', `/api/agents/${(await lead()).id}`, owner, {
        ...body,
        version: (await lead()).version,
      }),
    );
  /** 검토 루프의 검토(2단계) · Moda 판단(3단계)을 통과로 끝낸다: 그 뒤에 결과 카드가 생긴다 (2026-12-02) */
  async function passReview(chatId: unknown): Promise<void> {
    for (const [stage, text] of [
      ['review', { verdict: 'pass', summary: '괜찮아요', fixes: [] }],
      [
        'accept',
        {
          verdict: 'pass',
          summary: '조건을 채움',
          checklist: [{ item: '화면', score: 5, ok: true, note: '읽음' }],
        },
      ],
    ] as const) {
      const { jobs } = (await mcp(runner, 'next_jobs', { limit: 5 })) as { jobs: Json[] };
      const job = jobs.find((j) => {
        const chat = ((j.task as Json).payload as Json).chat as Json | undefined;
        return chat?.chatId === chatId && chat?.[stage] === true;
      });
      assert.ok(job, `${stage} 일이 없어요`);
      await mcp(runner, 'submit_result', {
        task_id: (job.task as Json).id,
        request_id: randomUUID(),
        status: 'done',
        result: { text: JSON.stringify(text) },
      });
      await drain();
    }
  }

  test('대표가 에이전트에게 make 일을 app_id로 맡기면 새 버전이 되고, 공개 앱이면 결과 카드에서 공개를 고른다', async () => {
    // 검토자를 정해 검토 루프의 2 · 3단계를 늘 지나게 한다 (다른 시험이 검토 에이전트를 멈춰도 같게)
    const checker = ok(
      await api.request('POST', '/api/agents', owner, {
        requestId: randomUUID(),
        name: `앱 코드 검토 ${mark}`,
        tool: 'codex',
      }),
      201,
    );
    try {
      const app = await publish(await newApp(`code-chat-${mark}`));
      // 대화는 대표가 맡고(O-2), 대표는 에이전트 누구에게나 맡긴다 (2026-11-21)
      const member = ok(
        await api.request('POST', '/api/agents', owner, {
          requestId: randomUUID(),
          name: `앱 꾸미기 ${mark}`,
          tool: 'claude',
        }),
        201,
      );
      const chat = ok(
        await api.request('POST', '/api/chats', owner, {
          requestId: randomUUID(),
          message: '글 목록을 카드로 바꿔 줘',
        }),
        201,
      );
      await drain();
      // 대표는 첫 대화를 열 때 생긴다
      await editLead({ reviewerId: checker.id, reviewerApproves: false });
      const turn = await turnOf(chat.id);
      // make가 아닌 일에는 app_id를 적지 못한다
      const wrong = await api.mcp(String(turn.run_token), 'tools/call', {
        name: 'delegate_task',
        arguments: {
          subtasks: [
            {
              request_id: randomUUID(),
              to_agent_id: member.id,
              kind: 'general',
              title: '카드',
              instruction: '카드로',
              app_id: app.id,
            },
          ],
        },
      });
      assert.equal((wrong.json().result as Json).isError, true, wrong.text);
      const delegated = await mcp(String(turn.run_token), 'delegate_task', {
        subtasks: [
          {
            request_id: randomUUID(),
            to_agent_id: member.id,
            kind: 'make',
            title: '글 목록 카드',
            instruction: '글 목록을 카드 두 줄로',
            app_id: app.id,
          },
        ],
      });
      const subtaskId = String(((delegated.subtasks as Json[])[0] as Json).task_id);
      const sub = ok(await api.get(`/api/tasks/${subtaskId}`, owner));
      assert.deepEqual(sub.appCode, { appId: app.id });

      await lease(subtaskId);
      const base = await mcp(slot, 'app_code_base', { task_id: subtaskId });
      assert.equal(base.app_id, app.id);
      await deliver(subtaskId, {
        'post-list.html': '<ul>{{#posts}}<li>{{title}}</li>{{/posts}}</ul>',
      });
      assert.deepEqual([(await code(app)).current, (await code(app)).pending], [null, 1]);

      await finish(await turnOf(chat.id));
      await drain();
      await passReview(chat.id);
      const card = (ok(await api.get(`/api/chats/${chat.id}`, owner)).card ?? null) as Json | null;
      assert.ok(card, '결과 카드가 없어요');
      const items = card.items as Json[];
      assert.deepEqual(
        items.map((i) => [i.kind, i.action, i.targetId, i.targetVersion, i.note]),
        [['action', 'app.app_code.show', app.id, 1, `${app.name} 버전 1`]],
        '앱 코드 일의 결과물(파일)은 카드에 싣지 않고 공개 승인 하나만',
      );
      // 같은 이벤트가 다시 와도 결재는 하나
      assert.equal(await api.unprocessed('app.app_code.added'), 0);

      ok(
        await api.request('POST', `/api/approvals/${card.id}/decide`, owner, {
          version: card.version,
          decision: 'approve',
          picked: [items[0]?.id],
        }),
      );
      await drain();
      assert.deepEqual([(await code(app)).current, (await code(app)).pending], [1, null]);
      // 흐름의 끝 (Moida 2 S6): 승인한 버전의 파일을 방문자가 본다
      const seen = ok(await screen(String(app.slug), 'post-list.html'));
      assert.deepEqual([seen.seq, (seen.static as Json).file], [1, 'post-list.html']);
    } finally {
      await editLead({ reviewerId: null });
    }
  });

  test('검수 승인을 켜면 앱 화면 공개는 검토 루프의 검토자가 app_code_base로 코드를 읽고, 루프를 통과하면 카드 없이 보인다 (2026-11-20 · 2026-12-02)', async () => {
    const app = await publish(await newApp(`code-inspect-${mark}`));
    const agent = (name: string, more: Json) =>
      api.request('POST', '/api/agents', owner, {
        requestId: randomUUID(),
        name: `${name} ${mark}`,
        tool: 'claude',
        ...more,
      });
    const member = ok(await agent('앱 화면 검수 대상', {}), 201);
    const inspector = ok(await agent('앱 화면 검수자', { tool: 'codex' }), 201);
    await editLead({ reviewerId: inspector.id, reviewerApproves: true });
    try {
      const chat = ok(
        await api.request('POST', '/api/chats', owner, {
          requestId: randomUUID(),
          message: '첫 화면을 바꿔 줘',
        }),
        201,
      );
      await drain();
      const turn = await turnOf(chat.id);
      const delegated = await mcp(String(turn.run_token), 'delegate_task', {
        subtasks: [
          {
            request_id: randomUUID(),
            to_agent_id: member.id,
            kind: 'make',
            title: '첫 화면',
            instruction: '첫 화면을 바꾼다',
            app_id: app.id,
          },
        ],
      });
      const subtaskId = String(((delegated.subtasks as Json[])[0] as Json).task_id);
      await lease(subtaskId);
      await deliver(subtaskId, { 'index.html': '<main>검수할 화면</main>' });
      await finish(await turnOf(chat.id));
      await drain();
      const { jobs } = (await mcp(runner, 'next_jobs', { limit: 5 })) as {
        jobs: Json[];
      };
      const inspection = jobs.find(
        (j) =>
          (((j.task as Json).payload as Json).inspect as Json | undefined)?.action ===
          'app.app_code.show',
      );
      assert.ok(inspection, '검토 작업이 없어요');
      assert.equal(
        (((inspection.task as Json).payload as Json).chat as Json | undefined)?.review,
        true,
        '검토 루프의 검토 일',
      );
      assert.equal(
        ok(await api.get(`/api/chats/${chat.id}`, owner)).card,
        null,
        '검토 중에는 카드 없음',
      );
      // 러너(빌린 기기)가 검수 일의 앱 코드를 받아 작업 폴더에 둔다 (AI의 실행 토큰은 받지 못한다)
      const base = await mcp(runner, 'app_code_base', { task_id: (inspection.task as Json).id });
      assert.equal(base.app_id, app.id, '검수 작업은 그 앱의 코드를 읽는다');
      const index = (base.files as Json[]).find((f) => f.name === 'index.html');
      assert.equal(index?.text, '<main>검수할 화면</main>', '확인 대기 버전을 본다');
      await mcp(runner, 'submit_result', {
        task_id: (inspection.task as Json).id,
        request_id: randomUUID(),
        status: 'done',
        result: { text: JSON.stringify({ verdict: 'pass', summary: '괜찮아요', fixes: [] }) },
      });
      await drain();
      // Moda 판단 (3단계)도 통과해야 검토자가 승인한다
      const accept = ((await mcp(runner, 'next_jobs', { limit: 5 })) as { jobs: Json[] }).jobs.find(
        (j) => (((j.task as Json).payload as Json).chat as Json | undefined)?.accept,
      );
      assert.ok(accept, 'Moda 판단 일이 없어요');
      await mcp(runner, 'submit_result', {
        task_id: (accept.task as Json).id,
        request_id: randomUUID(),
        status: 'done',
        result: {
          text: JSON.stringify({
            verdict: 'pass',
            summary: '조건을 채움',
            checklist: [{ item: '첫 화면', score: 5, ok: true, note: '코드를 읽음' }],
          }),
        },
      });
      await drain();
      assert.deepEqual([(await code(app)).current, (await code(app)).pending], [1, null]);
      assert.equal(
        ok(await api.get(`/api/chats/${chat.id}`, owner)).card,
        null,
        '관리자의 카드 없음',
      );
    } finally {
      await editLead({ reviewerId: null });
    }
  });

  test('비공개 앱: 받을 것이 앱 코드인 회차는 make 일이 끝나면 다시 맡기지 않는다 (승인 없이 바로 보인다, 스토어 2-6)', async () => {
    // 대화로 만든 페이지 앱은 페이지 없이 생기고 화면은 앱 코드다
    const app = await newApp(`code-private-${mark}`, 'page');
    const member = ok(
      await api.request('POST', '/api/agents', owner, {
        requestId: randomUUID(),
        name: `일정표 화면 ${mark}`,
        tool: 'claude',
      }),
      201,
    );
    const chat = ok(
      await api.request('POST', '/api/chats', owner, {
        requestId: randomUUID(),
        message: '여행 일정표 화면을 만들어 줘',
      }),
      201,
    );
    await drain();
    const turn = await turnOf(chat.id);
    await mcp(String(turn.run_token), 'set_deliver', { deliver: 'app_code', note: '앱 화면' });
    const delegated = await mcp(String(turn.run_token), 'delegate_task', {
      subtasks: [
        {
          request_id: randomUUID(),
          to_agent_id: member.id,
          kind: 'make',
          title: '일정표',
          instruction: '사흘 일정표 화면',
          app_id: app.id,
        },
      ],
    });
    const subtaskId = String(((delegated.subtasks as Json[])[0] as Json).task_id);
    await lease(subtaskId);
    await deliver(subtaskId, { 'index.html': '<main>{{app.name}} 일정표</main>' });
    assert.deepEqual(
      [(await code(app)).current, (await code(app)).pending],
      [1, null],
      '비공개 앱의 새 버전은 바로 보인다',
    );

    await finish(await turnOf(chat.id));
    await drain();
    const detail = ok(await api.get(`/api/chats/${chat.id}`, owner));
    assert.equal((detail.turns as Json[]).length, 1, '받을 것이 있어 다시 맡기지 않는다');
    assert.equal(detail.card, null, '카드에 실을 승인이 없다');
  });

  test('결과 카드의 공개 승인은 그사이 더 새 버전이 보이면 앞 버전으로 되돌리지 않는다', async () => {
    const app = await publish(await newApp(`code-chat2-${mark}`));
    for (const n of ['1', '2']) {
      assert.equal((await upload(app, zipOf({ 'index.html': `<p>${n}</p>` }))).status, 201);
      ok(
        await api.request('POST', `/api/apps/${app.id}/code/current`, owner, {
          version: (await appOf(app.id)).version,
          seq: Number(n),
        }),
      );
    }
    // 결과 카드에서 버전 1의 공개를 승인한 것과 같은 이벤트 (작업에 묶이지 않은 결재)
    const db = api.service(Database);
    const [row] = await db.sql`SELECT space_id FROM app.apps WHERE id = ${String(app.id)}`;
    const granted = (action: string) => db.sql`
      INSERT INTO platform.outbox (space_id, topic, payload)
      VALUES (${String(row?.space_id)}, 'task.approval.granted', ${db.sql.json({
        v: 1,
        approvalId: randomUUID(),
        taskId: null,
        agentId: randomUUID(),
        action,
        targetKind: 'app',
        targetId: String(app.id),
        targetVersion: 1,
        decidedBy: randomUUID(),
        note: null,
        chatId: randomUUID(),
        payload: null,
      })})`;
    await granted('app.app_code.show');
    while ((await worker.tick()) > 0);
    assert.equal((await code(app)).current, 2, '앞 버전으로 되돌리지 않는다');
  });
});
