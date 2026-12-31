import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { after, before, describe, mock, test } from 'node:test';
import { ServerRunnerPolicy } from '../modules/account';
import {
  Database,
  OutboxWorker,
  PluginRegistry,
  PluginService,
  SecretBox,
  SystemActor,
} from '../modules/platform';
import { ApiClient, type TestUser } from './api-client';
import { DesignPlan } from './design-plan';

// 기능 패키지 code-github (코드 작업 4단계): 저장소 등록 · 일 맡기기 · 칸 러너의 토큰 · PR 기록 · 결재 마무리.
// 보는 사람별: 방문자 · write 기기 · 칸이 아닌 러너 · 칸 러너 · 주인. PR은 칸 러너가 열고, 승인 = 머지는 패키지의 반복 작업이
// 테스트용 GitHub REST(plugins/code-github/server/fake-forge.ts, 검색 S8 (f))에 한다. CI · 미리 보기도 반복 작업이 읽는다.

type Json = Record<string, unknown>;
const BASE = '/api/p/code-github';
const TOKEN = 'github_test_only_0123456789';
const SHA = (n: number) => n.toString(16).padStart(40, 'a');

let api: ApiClient;
let owner: TestUser;
let writer: Readonly<Record<string, string>>;
let runner: string;
let slot: string;
let agentId: string;

/** MCP 목록의 GitHub 항목에 토큰을 넣는다 (없으면 추천 칸으로 만든다). 항목 id */
async function githubToken(secret: string): Promise<string> {
  const listed = ok(await api.get('/api/external-tools', owner)).tools as Json[];
  const found =
    listed.find((t) => String(t.url).startsWith('https://api.githubcopilot.com/')) ??
    ok(
      await api.request('POST', '/api/external-tools/presets/github', owner, {
        requestId: randomUUID(),
      }),
      201,
    );
  ok(
    await api.request('POST', `/api/external-tools/${found.id}/secret`, owner, {
      version: found.version,
      secret,
    }),
  );
  return String(found.id);
}

/** 가짜 저장소 서비스. 서버 코드는 src 밖을 가져오지 못해 실행 중에 불러온다 */
interface FakeForge {
  url: string;
  pulls: Map<number, { sha: string; merged: boolean; ref?: string; base?: string; title?: string }>;
  closed: Set<number>;
  statuses: Map<string, (string | { state: string; context: string; target_url?: string })[]>;
  runs: Map<string, { name: string; status: string; conclusion: string | null }[]>;
  suites: Map<
    string,
    {
      status: string;
      latest_check_runs_count: number;
      conclusion?: string;
      app?: { slug: string };
    }[]
  >;
  merged: [string, number, string][];
  repos: Json[];
  checked: string[];
  trees: Map<string, Json[]>;
  contents: Map<string, string>;
  searchItems: Json[];
  searched: string[];
  branches: Map<string, string>;
  opened: Json[];
  start(): Promise<string>;
  stop(): Promise<void>;
}
let forge: FakeForge;

/** 방금 올라온 커밋의 검사가 다 뜨기를 기다리는 2분이 지난 뒤 */
const LATER = 3 * 60_000;
/** 패키지의 반복 작업 하나를 30초마다 대신, 커밋이 올라오고 later만큼 지난 때로 지금 돌린다 */
async function runJob(name: 'merge' | 'ci', later = LATER): Promise<void> {
  const registry = api.service(PluginRegistry as unknown as new () => PluginRegistry);
  const job = registry.jobs().find((j) => j.plugin === 'code-github' && j.job.name === name);
  assert.ok(job, `반복 작업 ${name}이 등록됐다`);
  const now = Date.now;
  const clock = mock.method(Date, 'now', () => now() + later);
  await api.service(OutboxWorker).runJob(job);
  clock.mock.restore();
  await drain();
}
/** 승인된 머지 (반복 작업 merge) */
const runMerges = (later?: number) => runJob('merge', later);
/** 반복 작업 ci가 이 커밋을 읽을 때까지 (같은 DB의 다른 PR이 먼저 읽힐 수 있다) */
async function runChecksUntil(sha: string, later?: number): Promise<void> {
  const before = forge.checked.filter((c) => c === sha).length;
  for (let i = 0; i < 10; i++) {
    await runJob('ci', later);
    if (forge.checked.filter((c) => c === sha).length > before) return;
  }
  assert.fail(`반복 작업 ci가 ${sha}를 읽지 않았다`);
}

const ok = (res: { status: number; text: string; json(): unknown }, status = 200): Json => {
  assert.equal(res.status, status, res.text);
  return res.json() as Json;
};
const drain = async () => {
  const worker = api.service(OutboxWorker);
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
};

async function tool(
  token: string,
  name: string,
  args: Json = {},
): Promise<{ ok: boolean; body: Json }> {
  const res = await api.mcp(token, 'tools/call', {
    name,
    arguments: await DesignPlan.before(api, token, name, args),
  });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as {
    isError?: boolean;
    content: { text: string }[];
    structuredContent?: Json;
  };
  if (!result) throw new Error(res.text);
  return result.isError
    ? { ok: false, body: JSON.parse(result.content[0]?.text ?? '{}') }
    : { ok: true, body: result.structuredContent ?? {} };
}

async function newRepo(name = `app-${randomUUID().slice(0, 8)}`): Promise<Json> {
  return ok(
    await api.request('POST', `${BASE}/repos`, owner, {
      name,
      url: `https://github.com/me/${name}`,
      base: 'main',
      setup: 'pnpm install --frozen-lockfile',
      checks: ['pnpm check', 'pnpm test'],
    }),
  );
}

/** 저장소에 일을 맡기고 칸 러너가 빌린다. 같은 DB의 다른 시험이 남긴 일이 먼저 올 수 있어 이 일이 올 때까지 */
async function leasedJob(repo: Json, paths = ['src'], agent = agentId): Promise<Json> {
  const asked = ok(
    await api.request('POST', `${BASE}/repos/${repo.id}/tasks`, owner, {
      requestId: randomUUID(),
      instruction: `# 할 일\n\n버그를 고쳐 주세요 ${randomUUID()}`,
      paths,
      agentId: agent,
    }),
  );
  await drain();
  for (let round = 0; round < 20; round++) {
    const next = await tool(slot, 'next_jobs', { wait_seconds: 0, limit: 10, tools: ['claude'] });
    const job = (next.body.jobs as Json[]).find(
      (j) => String((j.task as Json).title).includes(String(repo.name)) && asked.requestId,
    );
    if (job) return job;
  }
  throw new Error('빌린 일이 없다');
}

/** 대표 (O-2). 없으면 첫 대화를 열어 만든다 */
async function leadOf(): Promise<Json> {
  const found = ok(await api.get('/api/agents/lead', owner)).lead as Json | null;
  if (found) return found;
  ok(
    await api.request('POST', '/api/chats', owner, {
      requestId: randomUUID(),
      message: '대표를 만드는 첫 대화',
    }),
    201,
  );
  return ok(await api.get('/api/agents/lead', owner)).lead as Json;
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  writer = { authorization: `Bearer ${await api.writeDevice(owner, 'code-writer')}` };
  runner = (await api.runnerDevice(owner, '내 러너')).token;
  const secret = api.service(ServerRunnerPolicy).codeSecret();
  slot = String(
    ok(await api.request('POST', '/api/devices/code-runner', owner, { secret, slot: '7' })).token,
  );
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
  const entry = resolve(process.cwd(), '../../plugins/code-github/server/fake-forge');
  const loaded = require(entry) as { FakeForge: new (token: string) => FakeForge };
  forge = new loaded.FakeForge(TOKEN);
  await forge.start();
  ok(await api.request('POST', '/api/plugins/code-github/enable', owner));
  ok(
    await api.request('PUT', '/api/plugins/code-github/settings', owner, {
      values: { apiUrl: forge.url },
    }),
  );
  // 토큰은 MCP 목록의 GitHub 항목에 (M1, 플러그인 API 0.30): code-github는 쓸 때마다 빌린다
  await githubToken(`Bearer ${TOKEN}`);
  agentId = String(
    ok(
      await api.request('POST', '/api/agents', owner, {
        requestId: randomUUID(),
        name: '코드 담당',
        tool: 'claude',
        approvalActions: ['code.pr.merge'],
      }),
      201,
    ).id,
  );
});
after(async () => {
  await forge.stop();
  await api.close();
});

describe('code-github: 저장소와 일 맡기기 (주인)', () => {
  test('방문자 · write 기기는 저장소 · PR을 보지도 바꾸지도 못한다', async () => {
    for (const headers of [{}, writer]) {
      for (const [method, path] of [
        ['GET', `${BASE}/repos`],
        ['POST', `${BASE}/repos`],
        ['GET', `${BASE}/pulls`],
      ] as const) {
        const res = await fetch(`${api.baseUrl}${path}`, {
          method,
          headers: { 'content-type': 'application/json', ...headers },
          body:
            method === 'POST'
              ? JSON.stringify({ name: 'x', url: 'https://github.com/a/b' })
              : undefined,
        });
        assert.equal(res.status, 403, `${method} ${path}`);
      }
    }
  });

  test('등록 · 고치기 · 보관: 주소 규칙, 같은 주소는 하나, 판이 다르면 409, 주소는 바꾸지 않는다', async () => {
    const repo = await newRepo();
    assert.equal(repo.base, 'main');
    assert.deepEqual(repo.checks, ['pnpm check', 'pnpm test']);
    for (const url of [
      'https://user:pw@github.com/me/x',
      'http://github.com/me/x',
      'https://github.com/me',
      'ftp://github.com/me/x',
    ]) {
      const res = await api.request('POST', `${BASE}/repos`, owner, { name: 'x', url });
      assert.equal(res.status, 422, `${url}: ${res.text}`);
    }
    const twice = await api.request('POST', `${BASE}/repos`, owner, { name: 'y', url: repo.url });
    assert.equal(twice.status, 409, twice.text);

    const fixed = ok(
      await api.request('PATCH', `${BASE}/repos/${repo.id}`, owner, {
        version: repo.version,
        setup: '',
        checks: ['npm test'],
        url: 'https://github.com/other/repo',
      }),
    );
    assert.deepEqual([fixed.setup, fixed.checks, fixed.url], ['', ['npm test'], repo.url]);
    const stale = await api.request('PATCH', `${BASE}/repos/${repo.id}`, owner, {
      version: repo.version,
      name: '옛 판',
    });
    assert.equal(stale.status, 409, stale.text);
    const archived = ok(
      await api.request('POST', `${BASE}/repos/${repo.id}/archive`, owner, {
        version: fixed.version,
      }),
    );
    assert.ok(archived.archivedAt);
    const list = ok(await api.get(`${BASE}/repos`, owner)).repos as Json[];
    assert.equal(
      list.some((r) => r.id === repo.id),
      false,
      '보관한 저장소는 목록에 없다',
    );
    const asked = await api.request('POST', `${BASE}/repos/${repo.id}/tasks`, owner, {
      requestId: randomUUID(),
      instruction: '고쳐 주세요',
      paths: ['src'],
    });
    assert.equal(asked.status, 422, '보관한 저장소에는 맡길 수 없다');
  });

  test('일을 맡기면 code 작업이 생기고 그때의 저장소 값이 실린다. 경로는 저장소 안의 상대 경로만', async () => {
    const repo = await newRepo();
    for (const paths of [
      [],
      ['/etc'],
      ['../up'],
      ['.github/workflows/ci.yml'],
      ['.github/actions/setup'],
    ]) {
      const res = await api.request('POST', `${BASE}/repos/${repo.id}/tasks`, owner, {
        requestId: randomUUID(),
        instruction: '고쳐 주세요',
        paths,
      });
      assert.equal(res.status, 422, `${JSON.stringify(paths)}: ${res.text}`);
    }
    const job = await leasedJob(repo, ['src/', 'docs']);
    const task = job.task as Json;
    assert.equal(task.kind, 'code');
    assert.match(String(task.title), new RegExp(`^${repo.name}: 버그를 고쳐 주세요`));
    assert.deepEqual((task.payload as Json).code, {
      repo: { id: repo.id, url: repo.url, base: 'main' },
      paths: ['src', 'docs'],
      setup: 'pnpm install --frozen-lockfile',
      checks: ['pnpm check', 'pnpm test'],
    });
  });
});

describe('code-github: 칸 러너의 토큰과 PR, 결재', () => {
  test('토큰은 그 작업의 임대를 쥔 칸 러너만 받는다', async () => {
    const repo = await newRepo();
    const job = await leasedJob(repo);
    const taskId = (job.task as Json).id;
    const notSlot = await tool(runner, 'code_credential', { task_id: taskId });
    assert.equal(notSlot.ok, false, '칸이 아닌 러너');
    const unknown = await tool(slot, 'code_credential', { task_id: randomUUID() });
    assert.equal(unknown.ok, false, '쥐지 않은 작업');
    const credential = await tool(slot, 'code_credential', { task_id: taskId });
    assert.equal(credential.ok, true, JSON.stringify(credential.body));
    assert.deepEqual(credential.body, {
      token: TOKEN,
      api_url: forge.url,
      forge: 'github',
      pull: null,
    });
    const ownerList = JSON.stringify(ok(await api.get(`${BASE}/repos`, owner)));
    assert.equal(ownerList.includes(TOKEN), false, '콘솔에는 토큰이 나가지 않는다');
  });

  test('PR을 남기면 판 1, 같은 head면 그대로, head가 바뀌면 판이 오른다. 다시 받은 토큰에는 이미 연 PR이 실린다', async () => {
    const repo = await newRepo();
    const job = await leasedJob(repo);
    const taskId = String((job.task as Json).id);
    const opened = (head: string, branch = `moida/${taskId}`) =>
      tool(slot, 'code_pull_opened', {
        task_id: taskId,
        number: 12,
        url: `https://github.com/me/${repo.name}/pull/12`,
        branch,
        head_sha: head,
        checks: [{ command: 'pnpm check', ok: true }],
      });
    assert.equal((await opened(SHA(1), 'moida/other')).ok, false, '그 작업의 브랜치만');
    const first = await opened(SHA(1));
    assert.equal(first.body.version, 1);
    assert.equal((await opened(SHA(1))).body.version, 1);
    const second = await opened(SHA(2));
    assert.deepEqual([second.body.pull_id, second.body.version], [first.body.pull_id, 2]);
    const credential = await tool(slot, 'code_credential', { task_id: taskId });
    assert.deepEqual(credential.body.pull, { number: 12, branch: `moida/${taskId}` });
    const pull = ok(await api.get(`${BASE}/pulls/${first.body.pull_id}`, owner));
    assert.deepEqual(
      [pull.repoName, pull.number, pull.headSha, pull.status],
      [repo.name, 12, SHA(2), 'open'],
    );
  });

  /** 칸 러너가 PR을 남기고 그 판으로 머지 승인을 올린 뒤 관리자가 승인한다 */
  async function approvedPull(number: number, sha: string, version?: number) {
    const repo = await newRepo();
    const job = await leasedJob(repo);
    const taskId = String((job.task as Json).id);
    forge.pulls.set(number, { sha, merged: false });
    const opened = await tool(slot, 'code_pull_opened', {
      task_id: taskId,
      number,
      url: `https://github.com/me/${repo.name}/pull/${number}`,
      branch: `moida/${taskId}`,
      head_sha: sha,
      checks: [],
    });
    const approval = await tool(String(job.run_token), 'request_approval', {
      request_id: `merge-${taskId}`,
      action: 'code.pr.merge',
      target_kind: 'pull_request',
      target_id: opened.body.pull_id,
      target_version: version ?? opened.body.version,
      note: 'PR을 열었어요',
    });
    assert.equal(approval.ok, true, JSON.stringify(approval.body));
    const pending = ok(await api.get(`/api/approvals/${approval.body.approval_id}`, owner));
    ok(
      await api.request('POST', `/api/approvals/${pending.id}/decide`, owner, {
        version: pending.version,
        decision: 'approve',
      }),
    );
    await drain();
    const task = async () => ok(await api.get(`/api/tasks/${taskId}`, owner));
    const pull = async () => ok(await api.get(`${BASE}/pulls/${opened.body.pull_id}`, owner));
    const approved = async () => ok(await api.get(`/api/approvals/${pending.id}`, owner));
    return { task, pull, approved };
  }

  test('승인 = 머지: 서버가 CI를 보고 PUT merge(merge_method: squash, sha)로 머지하면 작업이 끝난다 (GitHub, 검색 S8 (f))', async () => {
    const { task, pull, approved } = await approvedPull(31, SHA(31));
    assert.equal((await pull()).status, 'merging', '승인 뒤 반복 작업을 기다린다');
    assert.equal((await approved()).outcome, null, '승인했고 실행 중 (2026-12-07)');
    assert.equal((await task()).status, 'running', '승인 뒤 결과를 기다린다');
    forge.statuses.set(SHA(31), ['pending']);
    await runMerges();
    assert.equal((await pull()).status, 'merging', 'CI가 도는 동안은 기다린다');
    forge.statuses.set(SHA(31), ['success']);
    forge.runs.set(SHA(31), [{ name: 'test', status: 'in_progress', conclusion: null }]);
    await runMerges();
    assert.equal(
      (await pull()).status,
      'merging',
      'GitHub Actions의 check run이 도는 동안도 기다린다',
    );
    forge.runs.set(SHA(31), [{ name: 'test', status: 'completed', conclusion: 'success' }]);
    await runMerges(0);
    assert.equal((await pull()).status, 'merging', '방금 올라온 커밋은 검사가 다 뜰 때까지 2분');
    await runMerges();
    assert.equal((await pull()).status, 'merged');
    assert.equal((await task()).status, 'done');
    assert.equal((await approved()).outcome, 'done');
    assert.deepEqual(forge.merged.at(-1), ['squash', 31, SHA(31)]);
  });

  test('보이는 검사가 모두 통과했어도 묶음이 도는 중이면 기다리고, 다음 쪽의 실패도 본다', async () => {
    const passed = { name: 'lint', status: 'completed', conclusion: 'success' };
    const waiting = await approvedPull(34, SHA(34));
    forge.runs.set(SHA(34), [passed]);
    const running = { status: 'in_progress', latest_check_runs_count: 1 };
    const idle = { status: 'queued', latest_check_runs_count: 0, app: { slug: 'some-app' } };
    for (const suite of [running, { ...idle, app: { slug: 'github-actions' } }]) {
      forge.suites.set(SHA(34), [idle, suite]);
      await runMerges();
      assert.equal((await waiting.pull()).status, 'merging', '뒤의 작업이 아직 뜨지 않았다');
    }
    forge.suites.set(SHA(34), [idle, { ...running, status: 'completed' }]);
    await runMerges();
    assert.equal((await waiting.pull()).status, 'merged', '검사를 만들지 않는 앱은 세지 않는다');

    const many = Array.from({ length: 120 }, (_, i) => ({ ...passed, name: `lint ${i}` }));
    const failing = await approvedPull(35, SHA(35));
    forge.runs.set(SHA(35), [...many, { ...passed, name: 'test', conclusion: 'failure' }]);
    await runMerges();
    assert.equal((await failing.pull()).status, 'open', '둘째 쪽의 떨어진 check run');
    const old = await approvedPull(36, SHA(36));
    forge.statuses.set(SHA(36), [
      ...many.map((m) => ({ state: 'success', context: m.name })),
      { state: 'failure', context: 'deploy' },
    ]);
    await runMerges();
    assert.equal((await old.pull()).status, 'open', '둘째 쪽의 떨어진 커밋 상태');
    assert.ok(!forge.merged.some(([, n]) => n === 35 || n === 36));
  });

  test('Actions가 검사를 하나도 만들지 못하고 끝난 것도 본다: 실행 승인을 기다리면 기다리고, 워크플로가 틀렸으면 떨어진 것', async () => {
    const suite = (conclusion: string, slug = 'github-actions') => ({
      status: 'completed',
      conclusion,
      latest_check_runs_count: 0,
      app: { slug },
    });
    const waiting = await approvedPull(37, SHA(37));
    forge.suites.set(SHA(37), [suite('action_required')]);
    await runMerges();
    assert.equal((await waiting.pull()).status, 'merging', '사람이 실행을 승인해야 돈다');
    forge.suites.set(SHA(37), [suite('cancelled'), suite('failure', 'some-app')]);
    await runMerges();
    assert.equal((await waiting.pull()).status, 'merged');
    const broken = await approvedPull(38, SHA(38));
    forge.suites.set(SHA(38), [suite('startup_failure')]);
    await runMerges();
    assert.equal((await broken.pull()).status, 'open');
    assert.ok(!forge.merged.some(([, n]) => n === 38));
  });

  test('CI가 떨어지면 머지하지 않고 작업이 실패로 끝난다. 판이 다르면 바로 실패', async () => {
    const failing = await approvedPull(32, SHA(32));
    forge.statuses.set(SHA(32), ['success']);
    forge.runs.set(SHA(32), [{ name: 'test', status: 'completed', conclusion: 'failure' }]);
    await runMerges();
    assert.equal((await failing.pull()).status, 'open');
    const failed = await failing.task();
    assert.equal(failed.status, 'failed');
    assert.match(String((failed.result as Json).error), /CI가 통과하지 않았어요/);
    const outcome = await failing.approved();
    assert.equal(outcome.outcome, 'failed', '승인의 실행 결과에 실패와 까닭');
    assert.match(String(outcome.outcomeError), /CI가 통과하지 않았어요/);
    assert.equal(forge.pulls.get(32)?.merged, false);

    const stale = await approvedPull(33, SHA(33), 99);
    assert.equal((await stale.pull()).status, 'open');
    const staleTask = await stale.task();
    assert.equal(staleTask.status, 'failed');
    assert.match(String((staleTask.result as Json).error), /PR이 바뀌었어요/);
  });

  test('CI · 미리 보기: 반복 작업 ci가 열린 PR의 커밋 상태를 읽어 카드에 남기고, head가 바뀌면 지운다 (Moida 2 S2, 운영.md 8.2)', async () => {
    const repo = await newRepo();
    const job = await leasedJob(repo);
    const taskId = String((job.task as Json).id);
    const opened = (head: string) =>
      tool(slot, 'code_pull_opened', {
        task_id: taskId,
        number: 41,
        url: `https://forge.example/me/${repo.name}/pulls/41`,
        branch: `moida/${taskId}`,
        head_sha: head,
        checks: [],
      });
    const first = await opened(SHA(41));
    const pull = async () => ok(await api.get(`${BASE}/pulls/${first.body.pull_id}`, owner));
    assert.deepEqual([(await pull()).ci, (await pull()).previewUrl], [null, null], '아직 모름');
    forge.statuses.set(SHA(41), [
      { state: 'success', context: 'ci / check' },
      { state: 'pending', context: 'ci / preview', target_url: 'https://pr-41.preview.example' },
    ]);
    await runChecksUntil(SHA(41));
    let seen = await pull();
    assert.deepEqual(
      [seen.ci, seen.previewUrl],
      ['pending', 'https://pr-41.preview.example'],
      '하나라도 도는 중이면 pending, 미리 보기는 context에 preview',
    );
    assert.ok(seen.ciCheckedAt);
    forge.statuses.set(SHA(41), [
      { state: 'success', context: 'ci / check' },
      { state: 'success', context: 'ci / preview', target_url: 'javascript:alert(1)' },
    ]);
    await runChecksUntil(SHA(41), 0);
    assert.equal((await pull()).ci, 'pending', '방금 올라온 커밋은 통과로 보이지 않는다');
    await runChecksUntil(SHA(41));
    seen = await pull();
    assert.deepEqual([seen.ci, seen.previewUrl], ['success', null], 'http(s) 주소만 미리 보기로');

    await opened(SHA(42));
    seen = await pull();
    assert.deepEqual(
      [seen.ci, seen.previewUrl, seen.ciCheckedAt],
      [null, null, null],
      '새 head는 다시 모름',
    );
    forge.statuses.set(SHA(42), ['failure']);
    await runChecksUntil(SHA(42), 0);
    assert.equal((await pull()).ci, 'failure', '떨어진 것은 바로');
    const visitor = await api.get(`${BASE}/pulls/${first.body.pull_id}`);
    assert.notEqual(visitor.status, 200, '방문자는 PR을 보지 못한다');
  });
});

describe('코드 작업 5단계: 나눠 맡기기와 겹침', () => {
  let lead: string;
  let coder: string;
  /** 두 번째 칸 */
  let slot2: string;

  const newAgent = async (name: string, more: Json = {}) =>
    String(
      ok(
        await api.request('POST', '/api/agents', owner, {
          requestId: randomUUID(),
          name: `${name} ${randomUUID().slice(0, 6)}`,
          tool: 'claude',
          approvalActions: ['code.pr.merge'],
          ...more,
        }),
        201,
      ).id,
    );

  const sub = (paths: string[] | undefined, title = `고치기 ${paths?.join(',')}`) => ({
    request_id: randomUUID(),
    to_agent_id: coder,
    kind: 'code',
    title,
    instruction: '맡은 곳을 고쳐 주세요',
    done_when: ['테스트가 통과한다'],
    ...(paths ? { paths } : {}),
  });

  /** 칸이 빌린 일 중 이 저장소들의 일 (같은 DB의 다른 시험이 남긴 일은 빼고 본다) */
  async function leaseFrom(token: string, ...repos: Json[]): Promise<Json[]> {
    const next = await tool(token, 'next_jobs', { wait_seconds: 0, limit: 10, tools: ['claude'] });
    assert.equal(next.ok, true, JSON.stringify(next.body));
    const urls = repos.map((r) => r.url);
    return (next.body.jobs as Json[]).filter((j) => urls.includes(codeOf(j).repo.url));
  }

  async function ask(repo: Json, paths: string[], agent: string): Promise<void> {
    ok(
      await api.request('POST', `${BASE}/repos/${repo.id}/tasks`, owner, {
        requestId: randomUUID(),
        instruction: `${paths.join(',')} 고치기`,
        paths,
        agentId: agent,
      }),
    );
    await drain();
  }

  const codeOf = (job: Json) =>
    ((job.task as Json).payload as { code: { paths: string[]; repo: { url: string } } }).code;
  const pathsOf = (job: Json) => codeOf(job).paths;

  before(async () => {
    lead = String((await leadOf()).id);
    coder = await newAgent('코더');
    const secret = api.service(ServerRunnerPolicy).codeSecret();
    slot2 = String(
      ok(await api.request('POST', '/api/devices/code-runner', owner, { secret, slot: '8' })).token,
    );
  });

  test('대표는 code 일을 경로로 나눠 에이전트에게 맡긴다: 하위 작업은 저장소를 물려받고, 겹치거나 밖이거나 경로가 없으면 거절', async () => {
    const repo = await newRepo();
    const job = await leasedJob(repo, ['src', 'docs'], lead);
    const run = String(job.run_token);
    for (const [subtasks, problem] of [
      [[sub(['src']), sub(['src/a'])], /겹쳐요/],
      [[sub(['test'])], /고칠 수 있는 곳 밖/],
      [[sub(undefined)], /paths/],
    ] as const) {
      const refused = await tool(run, 'split', { subtasks });
      assert.equal(refused.ok, false, JSON.stringify(refused.body));
      assert.match(JSON.stringify(refused.body), problem);
    }

    const done = await tool(run, 'split', {
      subtasks: [sub(['src/a']), sub(['src/b']), sub(['docs'])],
    });
    assert.equal(done.ok, true, JSON.stringify(done.body));
    assert.equal(done.body.waiting, 'subtasks');
    const made = done.body.subtasks as Json[];
    assert.equal(made.length, 3);
    const child = ok(await api.get(`/api/tasks/${made[0]?.task_id}`, owner));
    const code = (child.payload as Json).code as Json;
    assert.equal(child.kind, 'code');
    assert.deepEqual(code.paths, ['src/a']);
    assert.deepEqual(code.repo, { id: repo.id, url: repo.url, base: 'main' });
    assert.deepEqual(code.checks, ['pnpm check', 'pnpm test']);
    const parent = ok(await api.get(`/api/tasks/${(job.task as Json).id}`, owner));
    assert.equal(parent.status, 'waiting');

    // 하위 작업을 기다리는 대표는 저장소를 쥐지 않는다: 칸 둘이 하위 작업을 동시에 빌린다
    const first = await leaseFrom(slot, repo);
    const second = await leaseFrom(slot2, repo);
    const leased = [...first, ...second].map(pathsOf).sort();
    assert.deepEqual(leased, [['docs'], ['src/a'], ['src/b']]);
  });

  test('칸은 같은 저장소에서 겹치는 일을 동시에 빌리지 않는다: 도는 동안 · PR 결재를 기다리는 동안', async () => {
    const repo = await newRepo();
    await ask(repo, ['src'], coder);
    await ask(repo, ['src/x'], coder);
    await ask(repo, ['docs'], coder);
    const first = await leaseFrom(slot, repo);
    assert.deepEqual(first.map(pathsOf).sort(), [['docs'], ['src']], '겹치는 src/x는 남는다');
    assert.deepEqual(await leaseFrom(slot2, repo), []);

    const holder = first.find((j) => pathsOf(j)[0] === 'src') as Json;
    const taskId = String((holder.task as Json).id);
    const opened = await tool(slot, 'code_pull_opened', {
      task_id: taskId,
      number: 9,
      url: `https://github.com/me/${repo.name}/pull/9`,
      branch: `moida/${taskId}`,
      head_sha: SHA(9),
      checks: [],
    });
    forge.pulls.set(9, { sha: SHA(9), merged: false });
    const approval = await tool(String(holder.run_token), 'request_approval', {
      request_id: `merge-${taskId}`,
      action: 'code.pr.merge',
      target_kind: 'pull_request',
      target_id: opened.body.pull_id,
      target_version: opened.body.version,
      note: 'PR',
    });
    assert.equal(approval.ok, true, JSON.stringify(approval.body));
    assert.deepEqual(await leaseFrom(slot2, repo), [], 'PR이 열린 동안에도 기다린다');

    const pending = ok(await api.get(`/api/approvals/${approval.body.approval_id}`, owner));
    ok(
      await api.request('POST', `/api/approvals/${pending.id}/decide`, owner, {
        version: pending.version,
        decision: 'approve',
      }),
    );
    await drain();
    await runMerges();
    assert.equal(ok(await api.get(`/api/tasks/${taskId}`, owner)).status, 'done');
    assert.deepEqual(
      (await leaseFrom(slot2, repo)).map(pathsOf),
      [['src/x']],
      '머지한 뒤에 빌린다',
    );
  });

  test('다른 저장소는 경로가 같아도 막지 않는다', async () => {
    const a = await newRepo();
    const b = await newRepo();
    await ask(a, ['.'], coder);
    await ask(b, ['.'], coder);
    const leased = await leaseFrom(slot, a, b);
    assert.deepEqual(leased.map((j) => codeOf(j).repo.url).sort(), [a.url, b.url].sort());
  });
});

describe('코드 작업 열기 (2026-11-15 C): 에이전트의 요청 → 승인 → 코드 작업', () => {
  /** 대표(O-2, 승인 동작 없이도 코드 작업 열기를 올린다)의 일을 내 러너가 빌린 작업 토큰 */
  async function partnerToken(): Promise<{ token: string; taskId: string }> {
    const lead = await leadOf();
    const task = ok(
      await api.request('POST', '/api/tasks', owner, {
        requestId: randomUUID(),
        agentId: lead.id,
        instruction: '로그인 버그 고쳐 줘',
      }),
      201,
    );
    for (let round = 0; round < 20; round++) {
      const next = await tool(runner, 'next_jobs', {
        wait_seconds: 0,
        limit: 10,
        tools: ['claude'],
      });
      const job = (next.body.jobs as Json[]).find((j) => (j.task as Json).id === task.id);
      if (job) return { token: String(job.run_token), taskId: String(task.id) };
    }
    throw new Error('빌린 일이 없다');
  }

  async function ask(token: string, repo: Json) {
    const asked = await tool(token, 'code_ask_task', {
      request_id: randomUUID(),
      repo_id: repo.id,
      paths: ['src/login'],
      instruction: '로그인 실패 시 다시 시도하게 고쳐요',
    });
    assert.equal(asked.ok, true, JSON.stringify(asked.body));
    const approval = await tool(token, 'code_task_start', {
      request_id: randomUUID(),
      ask_id: asked.body.ask_id,
      version: asked.body.version,
      note: '로그인 버그',
    });
    assert.equal(approval.ok, true, JSON.stringify(approval.body));
    return { askId: String(asked.body.ask_id), approvalId: String(approval.body.approval_id) };
  }

  async function decide(approvalId: string, decision: string) {
    const approval = ok(await api.get(`/api/approvals/${approvalId}`, owner));
    ok(
      await api.request('POST', `/api/approvals/${approvalId}/decide`, owner, {
        version: approval.version,
        decision,
        ...(decision === 'approve' ? {} : { note: '다르게' }),
      }),
    );
    await drain();
  }

  test('저장소 목록 → 요청 → 승인하면 코드 작업이 요청한 작업 아래에 열리고, 요청한 작업은 그 일을 기다렸다 결과를 받는다 (2026-12-07)', async () => {
    const repo = await newRepo();
    const { token, taskId } = await partnerToken();
    const listed = await tool(token, 'code_repos');
    assert.ok((listed.body.repos as Json[]).some((r) => r.id === repo.id));
    assert.equal('setup' in ((listed.body.repos as Json[])[0] ?? {}), false, '명령은 싣지 않는다');
    const { askId, approvalId } = await ask(token, repo);
    const seen = ok(await api.get(`${BASE}/asks/${askId}`, owner));
    assert.deepEqual([seen.status, seen.paths], ['asked', ['src/login']]);

    await decide(approvalId, 'approve');
    assert.equal(ok(await api.get(`${BASE}/asks/${askId}`, owner)).status, 'started');
    const { tasks } = ok(await api.get('/api/tasks?status=queued', owner)) as { tasks: Json[] };
    const code = tasks.find(
      (t) => t.kind === 'code' && String(t.title).startsWith(`${repo.name}:`),
    );
    assert.ok(code, '코드 작업이 열렸다');
    assert.equal(code.parentId, taskId, '요청한 작업 아래에 붙는다');
    const waiting = ok(await api.get(`/api/tasks/${taskId}`, owner));
    assert.deepEqual(
      [waiting.status, waiting.waitReason],
      ['waiting', 'subtasks'],
      '코드 작업을 기다린다',
    );
    const opened = ok(await api.get(`/api/approvals/${approvalId}`, owner));
    assert.deepEqual([opened.outcome, opened.outcomeError], ['done', null], '승인의 실행 결과');

    // 코드 작업이 끝나면(여기서는 멈춤) 요청한 작업이 깨어 결과를 받는다
    const child = ok(await api.get(`/api/tasks/${code.id}`, owner));
    ok(
      await api.request('POST', `/api/tasks/${code.id}/cancel`, owner, { version: child.version }),
    );
    await drain();
    assert.equal(ok(await api.get(`/api/tasks/${taskId}`, owner)).status, 'queued');
  });

  test('이어서 고치기 (2026-12-10): pull_number를 주면 새 작업이 그 PR의 브랜치 · 같은 PR을 이어 쓰고, 앞 작업은 승인을 거두고 끝난다', async () => {
    const repo = await newRepo();
    const old = await leasedJob(repo);
    const oldId = String((old.task as Json).id);
    const first = await tool(slot, 'code_pull_opened', {
      task_id: oldId,
      number: 77,
      url: `https://github.com/me/${repo.name}/pull/77`,
      branch: `moida/${oldId}`,
      head_sha: SHA(77),
      checks: [],
    });
    const merge = await tool(String(old.run_token), 'request_approval', {
      request_id: `merge-${oldId}`,
      action: 'code.pr.merge',
      target_kind: 'pull_request',
      target_id: first.body.pull_id,
      target_version: first.body.version,
      note: 'PR',
    });
    assert.equal(merge.ok, true, JSON.stringify(merge.body));

    const { token } = await partnerToken();
    const wrong = await tool(token, 'code_ask_task', {
      request_id: randomUUID(),
      repo_id: repo.id,
      paths: ['src'],
      instruction: '없는 PR',
      pull_number: 999,
    });
    assert.equal(wrong.ok, false, 'Moida가 연 열린 PR만');
    const asked = await tool(token, 'code_ask_task', {
      request_id: randomUUID(),
      repo_id: repo.id,
      paths: ['src'],
      instruction: '검토에서 나온 테스트 보강',
      pull_number: 77,
    });
    assert.equal(asked.ok, true, JSON.stringify(asked.body));
    const start = await tool(token, 'code_task_start', {
      request_id: randomUUID(),
      ask_id: asked.body.ask_id,
      version: asked.body.version,
      note: '이어서',
    });
    await decide(String(start.body.approval_id), 'approve');

    // 앞 작업이 머지 승인을 기다리며 src를 쥐고 있어도 이어서 고치는 일은 빌린다
    let next: Json | undefined;
    for (let round = 0; round < 20 && !next; round++) {
      const got = await tool(slot, 'next_jobs', { wait_seconds: 0, limit: 10, tools: ['claude'] });
      next = (got.body.jobs as Json[]).find((j) =>
        String((j.task as Json).title ?? '').includes('테스트 보강'),
      );
    }
    assert.ok(next, '이어서 고치는 일을 빌린다');
    const newId = String((next.task as Json).id);
    const code = ((next.task as Json).payload as Json).code as Json;
    assert.deepEqual(code.continue, { task_id: oldId, branch: `moida/${oldId}` });
    const credential = await tool(slot, 'code_credential', { task_id: newId });
    assert.deepEqual(credential.body.pull, { number: 77, branch: `moida/${oldId}` }, '앞 PR');

    const mine = await tool(slot, 'code_pull_opened', {
      task_id: newId,
      number: 77,
      url: `https://github.com/me/${repo.name}/pull/77`,
      branch: `moida/${newId}`,
      head_sha: SHA(78),
      checks: [],
    });
    assert.equal(mine.ok, false, '이어서 고치는 일의 브랜치는 앞 PR의 브랜치');
    const taken = await tool(slot, 'code_pull_opened', {
      task_id: newId,
      number: 77,
      url: `https://github.com/me/${repo.name}/pull/77`,
      branch: `moida/${oldId}`,
      head_sha: SHA(78),
      checks: [],
    });
    assert.equal(taken.ok, true, JSON.stringify(taken.body));
    assert.deepEqual([taken.body.pull_id, taken.body.version], [first.body.pull_id, 2], '같은 PR');
    await drain();
    assert.equal(ok(await api.get(`/api/tasks/${oldId}`, owner)).status, 'done', '앞 작업은 끝');
    const withdrawn = ok(await api.get(`/api/approvals/${merge.body.approval_id}`, owner));
    assert.equal(withdrawn.status, 'cancelled', '앞 머지 승인은 거둔다');
  });

  /** 이 저장소에 열린 코드 작업 (승인 요청 하나에 하나씩) */
  async function opened(repo: Json): Promise<Json[]> {
    const { tasks } = ok(await api.get('/api/tasks', owner)) as { tasks: Json[] };
    return tasks.filter((t) => t.kind === 'code' && String(t.title).startsWith(`${repo.name}:`));
  }

  test('AI가 전에 쓴 request_id를 다른 일에서 또 써도 옛 요청이 돌아오지 않는다. 같은 일의 재전송만 처음 요청 (2026-12-31)', async () => {
    const repo = await newRepo();
    const args = { request_id: 'fix-1', repo_id: repo.id, paths: ['src/a'], instruction: '고쳐요' };
    const before = await partnerToken();
    const first = await tool(before.token, 'code_ask_task', args);
    const resent = await tool(before.token, 'code_ask_task', args);
    assert.equal(resent.body.ask_id, first.body.ask_id, '재전송은 처음 요청');
    const other = await tool(before.token, 'code_ask_task', { ...args, instruction: '다른 일' });
    assert.notEqual(other.body.ask_id, first.body.ask_id, '지시가 다르면 다른 요청');
    const start = async (token: string, ask: Json) => {
      const approval = await tool(token, 'code_task_start', {
        request_id: 'start-1',
        ask_id: ask.ask_id,
        version: ask.version,
      });
      assert.equal(approval.ok, true, JSON.stringify(approval.body));
      await decide(String(approval.body.approval_id), 'approve');
      return ok(await api.get(`/api/approvals/${approval.body.approval_id}`, owner));
    };
    assert.equal((await start(before.token, first.body)).outcome, 'done');

    const after = await partnerToken();
    const next = await tool(after.token, 'code_ask_task', args);
    assert.notEqual(next.body.ask_id, first.body.ask_id, '다른 일이면 새 요청');
    assert.equal(next.body.status, 'asked');
    assert.equal((await start(after.token, next.body)).outcome, 'done');
    assert.equal((await opened(repo)).length, 2);
  });

  test('이미 연 요청의 ask_id를 다시 올려도 실패로 끝나지 않고 같은 지시로 새 작업을 연다 (2026-12-31)', async () => {
    const repo = await newRepo();
    const before = await partnerToken();
    const { askId, approvalId } = await ask(before.token, repo);
    await decide(approvalId, 'approve');
    const [old] = await opened(repo);
    const after = await partnerToken();
    const again = await tool(after.token, 'code_task_start', {
      request_id: randomUUID(),
      ask_id: askId,
      version: 1,
    });
    await decide(String(again.body.approval_id), 'approve');
    const result = ok(await api.get(`/api/approvals/${again.body.approval_id}`, owner));
    assert.deepEqual([result.outcome, result.outcomeError], ['done', null]);
    const tasks = await opened(repo);
    assert.equal(tasks.length, 2, '승인마다 작업 하나');
    assert.equal(tasks.find((t) => t.id !== old?.id)?.parentId, after.taskId);
    assert.equal(ok(await api.get(`/api/tasks/${after.taskId}`, owner)).waitReason, 'subtasks');
  });

  test('반려하면 요청이 닫히고 코드 작업은 열리지 않는다', async () => {
    const repo = await newRepo();
    const { token } = await partnerToken();
    const { askId, approvalId } = await ask(token, repo);
    await decide(approvalId, 'reject');
    assert.equal(ok(await api.get(`${BASE}/asks/${askId}`, owner)).status, 'dropped');
  });

  test('보관한 저장소 · 틀린 경로는 요청하는 자리에서 막힌다', async () => {
    const repo = await newRepo();
    const { token } = await partnerToken();
    const bad = await tool(token, 'code_ask_task', {
      request_id: randomUUID(),
      repo_id: repo.id,
      paths: ['../etc'],
      instruction: '고쳐요',
    });
    assert.equal(bad.body.code, 'rule_violation');
    ok(
      await api.request('POST', `${BASE}/repos/${repo.id}/archive`, owner, {
        version: repo.version,
      }),
    );
    const archived = await tool(token, 'code_ask_task', {
      request_id: randomUUID(),
      repo_id: repo.id,
      paths: ['src'],
      instruction: '고쳐요',
    });
    assert.equal(archived.body.code, 'rule_violation');
  });

  test('code_analyze (G4): 승인 없이 읽기만 하는 코드 작업(저장소 전체 · code.read)을 바로 열고, 같은 요청은 하나', async () => {
    const repo = await newRepo();
    const { token, taskId } = await partnerToken();
    const args = {
      request_id: `analyze-${randomUUID().slice(0, 8)}`,
      repo_id: repo.id,
      question: '예약 화면을 더하려면 어디를 고치나',
    };
    const opened = await tool(token, 'code_analyze', args);
    assert.equal(opened.ok, true, JSON.stringify(opened.body));
    assert.equal(opened.body.opened, true);
    assert.equal((await tool(token, 'code_analyze', args)).ok, true);
    await drain();
    const rows = await api.service(Database).sql<{ kind: string; status: string; payload: Json }[]>`
      SELECT kind, status, payload FROM task.tasks WHERE request_id = ${String(opened.body.request_id)}`;
    assert.equal(rows.length, 1, '같은 request_id는 작업 하나');
    const [task] = rows;
    assert.equal(task?.kind, 'code');
    const code = task?.payload.code as Json;
    assert.deepEqual([code.read, code.paths], [true, ['.']]);
    // 부른 일 아래에 붙고 그 일은 분석을 기다린다 (parentWaits 2026-12-07): 분석이 끝나면 깨어 결과를 받는다
    const [child] = await api.service(Database).sql<{ id: string; parent_id: string | null }[]>`
      SELECT id, parent_id FROM task.tasks WHERE request_id = ${String(opened.body.request_id)}`;
    assert.equal(child?.parent_id, taskId, '부른 일 아래에 붙는다');
    const waiting = ok(await api.get(`/api/tasks/${taskId}`, owner));
    assert.deepEqual([waiting.status, waiting.waitReason], ['waiting', 'subtasks']);
    const approvals = ok(await api.get('/api/approvals?status=pending', owner)) as {
      approvals?: Json[];
    };
    assert.ok(
      !(approvals.approvals ?? []).some(
        (a) => a.action === 'code.task.start' && JSON.stringify(a).includes('예약 화면'),
      ),
      '승인을 올리지 않는다',
    );
    ok(
      await api.request('POST', `${BASE}/repos/${repo.id}/archive`, owner, {
        version: repo.version,
      }),
    );
    const archived = await tool(token, 'code_analyze', { ...args, request_id: 'again' });
    assert.equal(archived.body.code, 'rule_violation');

    const row = ok(await api.get(`/api/tasks/${child?.id}`, owner));
    ok(
      await api.request('POST', `/api/tasks/${child?.id}/cancel`, owner, { version: row.version }),
    );
    await drain();
    assert.equal(
      ok(await api.get(`/api/tasks/${taskId}`, owner)).status,
      'queued',
      '분석이 끝나면 부른 일이 깨어난다',
    );
  });

  test('repo_tree · repo_read · repo_search (2026-12-07): 맡기지 않고 서버가 GitHub에서 바로 읽어 답만 준다', async () => {
    const repo = await newRepo();
    await newRepo();
    const { token } = await partnerToken();
    forge.trees.set('main', [
      { path: 'src', type: 'tree' },
      { path: 'src/app.ts', type: 'blob', size: 30 },
      { path: 'README.md', type: 'blob', size: 5 },
    ]);
    const tree = await tool(token, 'repo_tree', { repo_id: repo.id, path: 'src' });
    assert.equal(tree.ok, true, JSON.stringify(tree.body));
    assert.deepEqual(
      (tree.body.entries as Json[]).map((e) => [e.path, e.type]),
      [['src/app.ts', 'file']],
    );
    assert.equal(tree.body.ref, 'main', '빼면 저장소의 기준 가지');
    forge.contents.set('main:src/app.ts', 'line 1\nline 2\nline 3\n');
    const part = await tool(token, 'repo_read', {
      repo_id: repo.id,
      path: 'src/app.ts',
      start_line: 2,
      lines: 1,
    });
    assert.deepEqual(
      [part.body.text, part.body.start_line, part.body.total_lines, part.body.truncated],
      ['line 2', 2, 4, true],
    );
    const missing = await tool(token, 'repo_read', { repo_id: repo.id, path: 'nope.ts' });
    assert.equal(missing.body.code, 'not_found');
    forge.contents.set('main:logo.png', 'PNG\u0000\u0001');
    const binary = await tool(token, 'repo_read', { repo_id: repo.id, path: 'logo.png' });
    assert.equal(binary.body.reason, 'binary');
    forge.searchItems.push({ path: 'src/app.ts', text_matches: [{ fragment: 'line 2' }] });
    const found = await tool(token, 'repo_search', { repo_id: repo.id, query: 'line' });
    assert.deepEqual(found.body.hits, [{ path: 'src/app.ts', fragments: ['line 2'] }]);
    assert.match(forge.searched.at(-1) ?? '', new RegExp(`repo:me/${String(repo.name)}`));
    const many = await tool(token, 'repo_tree', {});
    assert.equal(many.body.reason, 'repo_required', '저장소가 여럿이면 repo_id를 묻는다');
    assert.ok(!JSON.stringify([tree, part, found]).includes(TOKEN), '토큰은 답에 없다');
  });

  test('바깥 PR (2026-12-10, 코드작업.md 9i): Moda가 code_pr_take로 들이고 머지 승인을 올리면, 사람이 승인한 뒤 본 커밋에만 머지된다', async () => {
    const repo = await newRepo();
    const full = `me/${repo.name}`;
    const { token } = await partnerToken();
    const outside = { merged: false, ref: 'claude/outside-fix', title: '바깥에서 연 PR' };
    const take = (number: number, sha: string, extra: Json = {}) =>
      tool(token, 'code_pr_take', { repo: full, number, head_sha: sha, ...extra });
    assert.equal((await take(71, SHA(71), { repo: 'me/unknown' })).ok, false, '등록한 저장소만');
    assert.equal((await take(71, 'abc')).ok, false, 'head_sha는 40자');
    assert.equal((await take(71, SHA(71))).body.reason, 'forge_refused', 'GitHub에 있는 PR만');
    forge.pulls.set(71, { ...outside, sha: SHA(71), ref: 'a#b' });
    assert.equal((await take(71, SHA(71))).ok, false, '브랜치 이름 규칙');
    forge.pulls.set(71, { ...outside, sha: SHA(71) });
    forge.closed.add(71);
    assert.equal((await take(71, SHA(71))).body.reason, 'closed', '닫힌 PR은 들이지 않는다');
    forge.closed.delete(71);
    forge.pulls.set(71, { ...outside, sha: SHA(71), base: 'release' });
    assert.equal((await take(71, SHA(71))).body.reason, 'other_base', '기준 브랜치에 합치는 PR만');
    forge.pulls.set(71, { ...outside, sha: SHA(71) });
    assert.equal(
      (await take(71, SHA(70))).body.reason,
      'head_changed',
      'Moda가 보지 않은 커밋은 들이지 않는다',
    );

    // 브랜치 · 제목은 Moda의 말이 아니라 GitHub의 것이 카드에 오른다
    const first = await take(71, SHA(71), { branch: 'main', title: '오타 하나 고침' });
    assert.equal(first.ok, true, JSON.stringify(first.body));
    assert.deepEqual([first.body.version, first.body.own], [1, false]);
    assert.equal((await take(71, SHA(71))).body.pull_id, first.body.pull_id, '같은 PR은 한 줄');
    const seen = ok(await api.get(`${BASE}/pulls/${first.body.pull_id}`, owner));
    assert.deepEqual(
      [seen.taskId, seen.title, seen.branch, seen.url],
      [null, '바깥에서 연 PR', 'claude/outside-fix', `https://github.com/me/${repo.name}/pull/71`],
    );
    assert.equal(
      (await api.get(`${BASE}/pulls/${first.body.pull_id}`)).status,
      403,
      '방문자는 못 본다',
    );

    // Moda는 승인 동작에 넣지 않아도 머지 승인을 올린다. 검토 일은 열지 않는다
    const asked = await tool(token, 'request_approval', {
      request_id: randomUUID(),
      action: 'code.pr.merge',
      target_kind: 'pull_request',
      target_id: first.body.pull_id,
      target_version: first.body.version,
      note: '테스트가 통과했고 바뀐 곳이 작아요',
    });
    assert.equal(asked.ok, true, JSON.stringify(asked.body));
    await drain();
    const pending = ok(await api.get(`/api/approvals/${asked.body.approval_id}`, owner));
    assert.equal(pending.status, 'pending', '머지는 사람이 정한다');
    ok(
      await api.request('POST', `/api/approvals/${pending.id}/decide`, owner, {
        version: pending.version,
        decision: 'approve',
      }),
    );
    await drain();
    forge.statuses.set(SHA(71), ['success']);
    await runMerges();
    const merged = ok(await api.get(`${BASE}/pulls/${first.body.pull_id}`, owner));
    assert.equal(merged.status, 'merged');
    assert.deepEqual(forge.merged.at(-1), ['squash', 71, SHA(71)]);

    // 본 뒤에 새 커밋이 오면: 다시 들이면 버전이 오르고 기다리던 승인은 거둬진다
    // (승인이 끝나면 앞의 일은 대기열로 돌아가 그 토큰은 끝난다: 새 일의 토큰으로)
    const next = await partnerToken();
    const takeNext = (number: number, sha: string) =>
      tool(next.token, 'code_pr_take', { repo: full, number, head_sha: sha });
    assert.equal((await takeNext(71, SHA(71))).ok, false, '머지한 PR은 다시 들이지 않는다');
    forge.pulls.set(72, { ...outside, sha: SHA(72) });
    const second = await takeNext(72, SHA(72));
    const old = await tool(next.token, 'request_approval', {
      request_id: randomUUID(),
      action: 'code.pr.merge',
      target_kind: 'pull_request',
      target_id: second.body.pull_id,
      target_version: second.body.version,
      note: '머지할게요',
    });
    forge.pulls.set(72, { ...outside, sha: SHA(73) });
    const moved = await takeNext(72, SHA(73));
    assert.deepEqual([moved.body.pull_id, moved.body.version], [second.body.pull_id, 2]);
    const withdrawn = ok(await api.get(`/api/approvals/${old.body.approval_id}`, owner));
    assert.equal(withdrawn.status, 'cancelled', '옛 커밋을 본 승인은 거둔다');

    // 승인을 올린 뒤 GitHub에서 합칠 브랜치를 바꾸면 승인해도 머지하지 않는다
    const last = await partnerToken();
    const again = await tool(last.token, 'request_approval', {
      request_id: randomUUID(),
      action: 'code.pr.merge',
      target_kind: 'pull_request',
      target_id: moved.body.pull_id,
      target_version: moved.body.version,
      note: '머지할게요',
    });
    assert.equal(again.ok, true, JSON.stringify(again.body));
    await drain();
    const card = ok(await api.get(`/api/approvals/${again.body.approval_id}`, owner));
    forge.pulls.set(72, { ...outside, sha: SHA(73), base: 'release' });
    forge.statuses.set(SHA(73), ['success']);
    const { version } = card;
    ok(
      await api.request('POST', `/api/approvals/${card.id}/decide`, owner, {
        version,
        decision: 'approve',
      }),
    );
    await drain();
    await runMerges();
    const kept = ok(await api.get(`${BASE}/pulls/${moved.body.pull_id}`, owner));
    assert.equal(kept.status, 'open');
    assert.match(String(kept.mergeError), /합칠 브랜치가/);
    assert.notEqual(forge.merged.at(-1)?.[1], 72);
  });

  test('사람이 웹에서 여는 PR (O3b): 올린 브랜치로 하나만, 표에는 바깥 PR처럼 한 줄', async () => {
    const repo = await newRepo();
    const full = `me/${repo.name}`;
    const branch = `moida/${randomUUID().slice(0, 8)}`;
    const body = { repo: full, branch, title: '이름을 고침', body: '까닭' };
    const open = (extra: Json = {}, who = owner) =>
      api.request('POST', `${BASE}/pulls`, who, { ...body, ...extra });
    const why = async (extra: Json) => {
      const res = await open(extra);
      return [res.status, (res.json() as Json).reason];
    };
    assert.equal((await api.request('POST', `${BASE}/pulls`, undefined, body)).status, 403);
    assert.equal((await api.request('POST', `${BASE}/pulls`, undefined, body, writer)).status, 403);
    assert.deepEqual(await why({ repo: 'me/unknown' }), [422, 'repo_unknown']);
    assert.deepEqual(await why({ branch: 'main' }), [422, 'base_branch']);
    assert.deepEqual(await why({}), [422, 'forge_refused'], '올리지 않은 브랜치');
    assert.equal(forge.opened.length, 0);

    const sha = randomUUID().replaceAll('-', '').padEnd(40, '0');
    forge.branches.set(branch, sha);
    const first = ok(await open());
    assert.deepEqual(
      [first.taskId, first.title, first.branch, first.headSha, first.status, first.version],
      [null, '이름을 고침', branch, sha, 'open', 1],
    );
    assert.equal(first.url, `https://github.com/${full}/pull/${first.number}`);
    assert.deepEqual(
      forge.opened.map((p) => [p.head, p.base, p.body]),
      [[branch, 'main', '까닭']],
    );
    // 커밋을 더 올리고 또 누르면 같은 PR이고, 승인은 새 커밋을 봐야 하게 버전이 오른다
    const next = sha.replace(/^.{4}/, 'beef');
    forge.branches.set(branch, next);
    const again = ok(await open({ title: '다른 제목' }));
    assert.deepEqual(
      [again.id, again.title, again.headSha, again.version],
      [first.id, '이름을 고침', next, 2],
    );
    assert.equal(forge.opened.length, 1);
    // GitHub에서 합칠 브랜치를 바꾼 PR이어도 새 PR을 열지 않는다
    Object.assign(forge.opened[0] as Json, { base: 'develop' });
    forge.branches.set(branch, sha);
    assert.equal(ok(await open()).id, first.id);
    assert.equal(forge.opened.length, 1);
  });

  test('요청 보기는 주인만 (방문자 · write 기기는 못 본다)', async () => {
    const repo = await newRepo();
    const { token } = await partnerToken();
    const { askId } = await ask(token, repo);
    assert.notEqual((await api.get(`${BASE}/asks/${askId}`)).status, 200);
    const asWriter = await api.request(
      'GET',
      `${BASE}/asks/${askId}`,
      undefined,
      undefined,
      writer,
    );
    assert.equal(asWriter.status, 403);
  });
});

describe('GitHub 토큰은 MCP 목록 한 곳에 (M1, 플러그인 API 0.30)', () => {
  test('추천 GitHub 항목은 읽기 전용 주소이고, 토큰을 바꾸면 다음 code_credential부터 새 토큰이다', async () => {
    const listed = ok(await api.get('/api/external-tools', owner)).tools as Json[];
    const github = listed.find((t) => t.name === 'github');
    assert.equal(github?.url, 'https://api.githubcopilot.com/mcp/readonly');
    const plugins = ok(await api.get('/api/plugins', owner)).plugins as Json[];
    const code = plugins.find((p) => p.name === 'code-github') as Json;
    assert.deepEqual(
      (code.settings as Json[]).map((s) => s.key),
      ['apiUrl'],
      'code-github에는 토큰 칸이 없다',
    );

    await githubToken('Bearer github_next_token_987654321');
    const repo = await newRepo();
    const job = await leasedJob(repo);
    const credential = await tool(slot, 'code_credential', { task_id: (job.task as Json).id });
    assert.equal(credential.body.token, 'github_next_token_987654321', '"Bearer "는 떼고 준다');
    await githubToken(`Bearer ${TOKEN}`);
  });

  test('GitHub 항목이 없으면 칸 러너는 토큰을 받지 못한다 (422). 옛 패키지 토큰은 시작할 때 GitHub 항목으로 옮긴다', async () => {
    const repo = await newRepo();
    const job = await leasedJob(repo);
    const taskId = (job.task as Json).id;
    const listed = ok(await api.get('/api/external-tools', owner)).tools as Json[];
    const github = listed.find((t) => t.name === 'github') as Json;
    const removed = await api.request('POST', `/api/external-tools/${github.id}/delete`, owner, {
      version: github.version,
    });
    assert.equal(removed.status, 204, removed.text);
    const missing = await tool(slot, 'code_credential', { task_id: taskId });
    assert.equal(missing.ok, false);
    assert.equal(missing.body.code, 'rule_violation');

    // 0.5까지의 code-github가 넣어 둔 토큰 (목록 파일에서는 빠진 이름)
    const box = SecretBox.fromEnv(process.env);
    const sealed = box.seal(TOKEN);
    const db = api.service(Database);
    await db.sql`
      INSERT INTO platform.plugin_settings (plugin, key, secret_ciphertext, secret_nonce, updated_by)
      VALUES ('code-github', 'token', ${sealed.ciphertext}, ${sealed.nonce}, 'test')
      ON CONFLICT (plugin, key) DO UPDATE SET secret_ciphertext = EXCLUDED.secret_ciphertext,
        secret_nonce = EXCLUDED.secret_nonce, value = NULL`;
    assert.equal(await api.service(PluginService).adoptMoved(new SystemActor()), 1);
    const left = await db.sql`
      SELECT 1 FROM platform.plugin_settings WHERE plugin = 'code-github' AND key = 'token'`;
    assert.equal(left.length, 0, '옮긴 값은 패키지 설정에서 지운다');
    const adopted = (ok(await api.get('/api/external-tools', owner)).tools as Json[]).find(
      (t) => t.name === 'github',
    );
    assert.equal(adopted?.url, 'https://api.githubcopilot.com/mcp/readonly');
    assert.equal(adopted?.hasSecret, true);
    const credential = await tool(slot, 'code_credential', { task_id: taskId });
    assert.equal(credential.body.token, TOKEN);
  });
});

describe('새 프로젝트의 GitHub 저장소 목록 (K3a, GET remote-repos)', () => {
  const remote = (name: string, extra: Json = {}) => ({
    full_name: `me/${name}`,
    html_url: `https://github.com/me/${name}`,
    default_branch: 'main',
    private: true,
    pushed_at: '2026-12-01T00:00:00Z',
    ...extra,
  });

  test('토큰으로 보이는 저장소를 주고, 등록한 저장소면 repoId를 함께 준다. 주인만', async () => {
    const mine = await newRepo();
    const fresh = `fresh-${randomUUID().slice(0, 8)}`;
    forge.repos.splice(
      0,
      forge.repos.length,
      remote(String(mine.name)),
      remote(fresh, { default_branch: 'dev' }),
    );
    const listed = ok(await api.get(`${BASE}/remote-repos`, owner)).repos as Json[];
    assert.deepEqual(
      listed.map((r) => [r.fullName, r.defaultBranch, r.private, r.repoId]),
      [
        [`me/${mine.name}`, 'main', true, mine.id],
        [`me/${fresh}`, 'dev', true, null],
      ],
    );
    assert.equal((await api.get(`${BASE}/remote-repos`)).status, 403);
    const asWriter = await api.request('GET', `${BASE}/remote-repos`, owner, undefined, writer);
    assert.equal(asWriter.status, 403, asWriter.text);
  });

  test('GitHub가 토큰을 받지 않으면 422 forge_refused, 토큰이 없으면 422', async () => {
    await githubToken('Bearer github_wrong_token_000000');
    const refused = await api.get(`${BASE}/remote-repos`, owner);
    assert.equal(refused.status, 422, refused.text);
    assert.equal(refused.json().reason, 'forge_refused');
    const listed = ok(await api.get('/api/external-tools', owner)).tools as Json[];
    const github = listed.find((t) => t.name === 'github') as Json;
    const removed = await api.request('POST', `/api/external-tools/${github.id}/delete`, owner, {
      version: github.version,
    });
    assert.equal(removed.status, 204, removed.text);
    const missing = await api.get(`${BASE}/remote-repos`, owner);
    assert.equal(missing.status, 422, missing.text);
    await githubToken(`Bearer ${TOKEN}`);
  });
});
