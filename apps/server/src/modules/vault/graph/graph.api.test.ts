import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { Database, DomainEvent, Outbox, OutboxWorker } from '../../platform';

// 그래프. 보이는 범위는 서버가 거른다: 방문자에게 비공개 wiki·세션의 이름·id·날짜가 닿지 않는다 (기획서 9장, 원칙 4·5).
// 블로그 글은 그래프에 없다 (2026-12-01, 원칙 4: wiki는 참고 자료일 뿐 글과 잇지 않는다).

type Json = Record<string, unknown>;
type Graph = { nodes: Json[]; edges: Json[] };

let api: ApiClient;
let owner: TestUser;
let db: Database;
let worker: OutboxWorker;
let spaceId: string;
/** 기본 권한 (upload · read_public) */
let laptop: string;
/** read_all · tidy */
let tidier: string;

/** 글을 넣는 공개 앱 (스토어 1-2: 방문자 그래프는 앱도 공개인 글만, blog.app.changed로 사본을 둔다) */
const APP = randomUUID();
/** 앞 테스트의 것과 섞이지 않는 이름 */
const named = (label: string) => `${label} ${randomUUID().slice(0, 8)}`;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function call(
  token: string,
  name: string,
  args: Json,
): Promise<{ ok: boolean; body: Json; text: string }> {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as {
    isError?: boolean;
    content: { text: string }[];
    structuredContent?: Json;
  };
  return result.isError
    ? { ok: false, body: JSON.parse(result.content[0]?.text ?? '{}'), text: res.text }
    : { ok: true, body: result.structuredContent ?? {}, text: res.text };
}

const ownerGraph = async (): Promise<Graph> =>
  ok(await api.get('/api/graph', owner)) as unknown as Graph;

const publicGraph = async (as?: TestUser): Promise<Graph> =>
  ok(await api.get('/api/graph/public', as)) as unknown as Graph;

const newCategory = async (name = named('구역')): Promise<Json> =>
  ok(await api.request('POST', '/api/categories', owner, { requestId: randomUUID(), name }), 201);

async function newWiki(open: boolean, more: Json = {}): Promise<Json> {
  const wiki = ok(
    await api.request('POST', '/api/wikis', owner, {
      requestId: randomUUID(),
      title: named(open ? '공개 wiki' : '비공개 wiki'),
      bodyMd: '## 본문\n내용',
      ...more,
    }),
    201,
  );
  if (!open) return wiki;
  return ok(
    await api.request('PUT', `/api/wikis/${wiki.id}`, owner, {
      version: wiki.version,
      title: wiki.title,
      bodyMd: wiki.bodyMd,
      visibility: 'public',
    }),
  );
}

async function newSession(open: boolean, wikiId: unknown = null, title = named('세션')) {
  const saved = await call(laptop, 'save_session', {
    request_id: randomUUID(),
    source_session_id: randomUUID(),
    tool: 'claude-code',
    project: 'moida',
    title,
    did: '한 일',
  });
  assert.equal(saved.ok, true, saved.text);
  const id = String(saved.body.session_id);
  await db.sql`
    UPDATE vault.sessions
    SET visibility = ${open ? 'public' : 'private'}, wiki_id = ${wikiId as string | null}
    WHERE node_id = ${id}`;
  return { id, title };
}

/** 선은 변경 묶음으로만 생긴다 */
async function addEdge(src: unknown, dst: unknown, kind: string): Promise<void> {
  const set = await call(tidier, 'submit_changes', {
    request_id: randomUUID(),
    message: '선 잇기',
    ops: [{ op: 'edge.add', payload: { src, dst, kind } }],
  });
  assert.equal(set.ok, true, set.text);
  assert.equal((set.body.ops as Json[])[0]?.status, 'applied', set.text);
}

/** blog가 보낸 것처럼 글 이벤트를 outbox와 에이전트로 흘린다 */
async function postEvent(topic: string, data: Json): Promise<void> {
  const event = new DomainEvent(topic, 1, spaceId, data);
  await db.transaction((tx) => new Outbox(tx).publish([event]));
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
}

const nodeOf = (graph: Graph, id: unknown) => graph.nodes.find((n) => n.id === id);

const hasEdge = (graph: Graph, src: unknown, dst: unknown, kind: string) =>
  graph.edges.some((e) => e.src === src && e.dst === dst && e.kind === kind);

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  worker = api.service(OutboxWorker);
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, {
    name: '돌무더기',
    siteUrl: api.baseUrl,
    version,
  });
  laptop = await api.connectDevice(owner, 'graph-laptop');
  tidier = await api.connectDevice(owner, 'graph-tidier');
  const { devices } = ok(await api.get('/api/devices', owner)) as {
    devices: { id: string; name: string; version: number }[];
  };
  const device = devices.find((d) => d.name === 'graph-tidier');
  ok(
    await api.request('PATCH', `/api/devices/${device?.id}`, owner, {
      scopes: ['read_all', 'tidy'],
      version: device?.version,
    }),
  );
  const { id } = await newWiki(false);
  const [wiki] = await db.sql`SELECT space_id FROM vault.wikis WHERE node_id = ${String(id)}`;
  spaceId = String(wiki?.space_id);
});

after(() => api.close());

describe('주인의 그래프', () => {
  test('방문자와 기기는 볼 수 없다', async () => {
    assert.equal((await api.get('/api/graph')).status, 403);
    const res = await fetch(`${api.baseUrl}/api/graph`, {
      headers: { authorization: `Bearer ${tidier}` },
    });
    assert.equal(res.status, 403);
  });

  test('점 세 종류와 주소, 선 두 종류가 보인다', async () => {
    const category = await newCategory();
    const main = await newWiki(false, { categoryId: category.id });
    const other = await newWiki(true);
    const session = await newSession(false, main.id);
    const lost = await newSession(false);
    await addEdge(session.id, other.id, 'material');
    await addEdge(main.id, other.id, 'link');

    const graph = await ownerGraph();
    assert.deepEqual(nodeOf(graph, category.id), {
      id: category.id,
      kind: 'category',
      label: category.name,
      parent: null,
    });
    assert.deepEqual(nodeOf(graph, main.id), {
      id: main.id,
      kind: 'wiki',
      label: main.title,
      parent: category.id,
      visibility: 'private',
    });
    assert.deepEqual(nodeOf(graph, session.id), {
      id: session.id,
      kind: 'session',
      label: session.title,
      parent: main.id,
      visibility: 'private',
    });
    assert.equal(nodeOf(graph, lost.id)?.parent, null, '정리 전 세션은 도착 구역');
    assert.equal(nodeOf(graph, other.id)?.parent, null, '카테고리가 없는 wiki는 미분류');
    assert.equal(hasEdge(graph, session.id, other.id, 'material'), true);
    assert.equal(
      hasEdge(graph, main.id, other.id, 'link') || hasEdge(graph, other.id, main.id, 'link'),
      true,
    );
  });

  test('휴지통의 점은 빠지고 그쪽을 가리키던 주소는 빈다', async () => {
    const wiki = await newWiki(false);
    const session = await newSession(false, wiki.id);
    await db.sql`UPDATE vault.nodes SET deleted_at = now() WHERE id = ${String(wiki.id)}`;
    const graph = await ownerGraph();
    assert.equal(nodeOf(graph, wiki.id), undefined);
    assert.equal(nodeOf(graph, session.id)?.parent, null);
  });

  test('글이 공개돼도 그래프에는 글 점이 없다 (2026-12-01)', async () => {
    const postId = randomUUID();
    await postEvent('blog.post.published', {
      postId,
      slug: named('글').replace(' ', '-'),
      title: named('글'),
      status: 'published',
      appId: APP,
      postVersion: 1,
      excerpt: '앞부분',
    });
    assert.equal(await api.unprocessed('blog.post.published'), 0);
    for (const graph of [await ownerGraph(), await publicGraph()]) {
      assert.equal(nodeOf(graph, postId), undefined);
      assert.equal(graph.nodes.filter((n) => n.kind === 'post').length, 0);
      assert.equal(graph.edges.filter((e) => e.kind === 'ref').length, 0);
    }
  });
});

describe('방문자의 그래프', () => {
  test('공개한 것과 카테고리 이름만 온다. 비공개는 이름도 id도 없다', async () => {
    const category = await newCategory();
    const open = await newWiki(true, { categoryId: category.id });
    const secret = await newWiki(false, { categoryId: category.id });
    const openSession = await newSession(true, open.id);
    const secretSession = await newSession(false, open.id, named('비밀 세션'));
    await newSession(false, secret.id);

    const res = await api.get('/api/graph/public');
    const graph = res.json() as unknown as Graph;
    assert.equal(res.status, 200);
    assert.equal(res.header('cache-control'), 'no-store');
    assert.equal(nodeOf(graph, category.id)?.label, category.name);
    assert.equal(nodeOf(graph, open.id)?.parent, category.id);
    assert.equal(nodeOf(graph, openSession.id)?.parent, open.id);
    for (const hidden of [secret.id, secret.title, secretSession.id, secretSession.title])
      assert.equal(res.text.includes(String(hidden)), false, String(hidden));
  });

  test('비공개 wiki로 가는 연결은 흔적이 없다', async () => {
    const secret = await newWiki(false);
    const open = await newWiki(true);
    const session = await newSession(true, secret.id);
    await addEdge(open.id, secret.id, 'link');
    await addEdge(session.id, open.id, 'material');

    const res = await api.get('/api/graph/public');
    const graph = res.json() as unknown as Graph;
    assert.equal(res.text.includes(String(secret.id)), false);
    assert.equal(nodeOf(graph, session.id)?.parent, null, '주소로 비공개 id가 새지 않는다');
    assert.equal(hasEdge(graph, session.id, open.id, 'material'), true, '공개끼리의 선은 보인다');
    assert.equal(
      graph.edges.some((e) => e.kind === 'link' && (e.src === open.id || e.dst === open.id)),
      false,
      '비공개 wiki로 가는 링크는 없다',
    );
  });

  test('주인이 불러도 방문자가 보는 그대로다', async () => {
    const secret = await newWiki(false);
    const res = await api.get('/api/graph/public', owner);
    assert.equal(res.status, 200);
    assert.equal(res.text.includes(String(secret.title)), false);
    assert.deepEqual(res.json(), await publicGraph());
  });
});

describe('neighbors', () => {
  const neighbors = (token: string, id: unknown) => call(token, 'neighbors', { node_id: id });

  test('read_public은 공개 점과 공개 이웃만 본다', async () => {
    const category = await newCategory();
    const wiki = await newWiki(true, { categoryId: category.id });
    const open = await newSession(true, wiki.id);
    const secret = await newSession(false, wiki.id, named('비밀 세션'));
    const hidden = await newWiki(false);
    await addEdge(wiki.id, hidden.id, 'link');

    const { body, text } = await neighbors(laptop, wiki.id);
    assert.equal((body.node as Json).id, wiki.id);
    const near = body.neighbors as Json[];
    assert.deepEqual(
      near.map((n) => [n.id, n.relation]).sort(),
      [
        [category.id, 'parent'],
        [open.id, 'child'],
      ].sort(),
    );
    assert.deepEqual(Object.keys(near[0] ?? {}), ['id', 'kind', 'label', 'relation']);
    assert.equal(text.includes(secret.id), false);
    assert.equal(text.includes(secret.title), false);
    assert.equal(text.includes(String(hidden.id)), false);
  });

  test('볼 수 없는 점은 없는 점과 똑같이 답한다', async () => {
    const secret = await newWiki(false);
    const session = await newSession(false);
    const missing = await neighbors(laptop, randomUUID());
    for (const id of [secret.id, session.id]) {
      const res = await neighbors(laptop, id);
      assert.equal(res.ok, false);
      assert.deepEqual(res.body, missing.body);
    }
  });

  test('read_all은 비공개 점과 이웃까지 본다', async () => {
    const secret = await newWiki(false);
    const other = await newWiki(false);
    const session = await newSession(false, secret.id);
    await addEdge(session.id, other.id, 'material');
    await addEdge(secret.id, other.id, 'link');

    const { body } = await neighbors(tidier, other.id);
    const relations = (body.neighbors as Json[]).map((n) => [n.id, n.relation]);
    assert.deepEqual(
      relations.sort(),
      [
        [session.id, 'material'],
        [secret.id, 'link'],
      ].sort(),
    );
    assert.equal(((await neighbors(tidier, session.id)).body.node as Json).label, session.title);
  });

  test('읽기 권한이 없는 기기에게는 보이지 않는다', async () => {
    const name = `graph-upload-${randomUUID()}`;
    const token = await api.connectDevice(owner, name);
    const { devices } = ok(await api.get('/api/devices', owner)) as {
      devices: { id: string; name: string; version: number }[];
    };
    const device = devices.find((d) => d.name === name);
    ok(
      await api.request('PATCH', `/api/devices/${device?.id}`, owner, {
        scopes: ['upload'],
        version: device?.version,
      }),
    );
    const list = (await api.mcp(token, 'tools/list')).json().result as {
      tools: { name: string }[];
    };
    assert.equal(
      list.tools.some((t) => t.name === 'neighbors'),
      false,
    );
  });
});
