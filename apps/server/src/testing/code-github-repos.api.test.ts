import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { OutboxWorker, PluginRegistry } from '../modules/platform';
import { ApiClient, TestUser } from './api-client';

// GitHub 연결을 대화로 (2026-12-07, docs/코드작업.md 9h): Moda가 MCP 목록의 GitHub 토큰으로 저장소를 보고
// 대화의 프로젝트에 잇거나(승인 없음) 새로 만든다. 만들기(비공개 · 공개) · 바꿔 잇기는 Moda가 승인 (2026-12-10).
// 테스트용 GitHub REST(plugins/code-github/server/fake-forge.ts)에 한다

type Json = Record<string, unknown>;
const BASE = '/api/p/code-github';
const TOKEN = 'github_test_only_repos_0123456789';

interface FakeForge {
  url: string;
  repos: Json[];
  created: Json[];
  login: string;
  denyCreate: boolean;
  start(): Promise<string>;
  stop(): Promise<void>;
}

let api: ApiClient;
let owner: TestUser;
let runner: string;
let forge: FakeForge;

const ok = (res: { status: number; text: string; json(): unknown }, status = 200): Json => {
  assert.equal(res.status, status, res.text);
  return res.json() as Json;
};
const drain = async () => {
  const worker = api.service(OutboxWorker);
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
};

async function tool(token: string, name: string, args: Json = {}) {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as {
    isError?: boolean;
    content: { text: string }[];
    structuredContent?: Json;
  };
  return result.isError
    ? { ok: false, body: JSON.parse(result.content[0]?.text ?? '{}') as Json }
    : { ok: true, body: result.structuredContent ?? {} };
}

async function runCreates(): Promise<void> {
  const registry = api.service(PluginRegistry as unknown as new () => PluginRegistry);
  const job = registry
    .jobs()
    .find((j) => j.plugin === 'code-github' && j.job.name === 'repo-create');
  assert.ok(job, '반복 작업 repo-create가 등록됐다');
  await api.service(OutboxWorker).runJob(job);
  await drain();
}

function remote(fullName: string, isPrivate = true): Json {
  return {
    full_name: fullName,
    html_url: `https://github.com/${fullName}`,
    default_branch: 'main',
    private: isPrivate,
    pushed_at: '2026-12-01T00:00:00Z',
  };
}

/**
 * 프로젝트에 묶인 대화의 Moda 회차 토큰. project가 없으면 새 프로젝트.
 * 승인을 올리면 그 회차는 기다리며 토큰이 끝나므로, 이어서 부를 것은 같은 프로젝트의 새 회차로
 */
async function modaTurn(project?: string): Promise<{ token: string; projectId: string }> {
  const mark = randomUUID().slice(0, 8);
  const made =
    project !== undefined
      ? { id: project }
      : ok(
          await api.request('POST', '/api/projects', owner, {
            requestId: randomUUID(),
            kind: 'plain',
            name: `앱 ${mark}`,
            slug: `app-${mark}`,
          }),
          201,
        );
  const chat = ok(
    await api.request('POST', '/api/chats', owner, {
      requestId: randomUUID(),
      message: '저장소 이어 줘',
      projectId: made.id,
    }),
    201,
  );
  await drain();
  for (let round = 0; round < 20; round++) {
    const next = await tool(runner, 'next_jobs', { wait_seconds: 0, limit: 10, tools: ['claude'] });
    const job = (next.body.jobs as Json[]).find(
      (j) =>
        ((j.task as Json).payload as Json).chat !== undefined &&
        (((j.task as Json).payload as Json).chat as Json).chatId === chat.id,
    );
    if (job) return { token: String(job.run_token), projectId: String(made.id) };
    await drain();
  }
  throw new Error('대화의 회차를 빌리지 못했다');
}

const repoOf = async (projectId: string) =>
  (ok(await api.get(`/api/projects/${projectId}`, owner)).repoId as string | null) ?? null;

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  // 기기 · 러너 연결이 사이트 주소를 쓴다 (writeDevice가 이 서버의 주소로 정한다)
  await api.writeDevice(owner, 'repos-writer');
  runner = String((await api.runnerDevice(owner, '저장소 러너')).token);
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
  const preset = ok(
    await api.request('POST', '/api/external-tools/presets/github', owner, {
      requestId: randomUUID(),
    }),
    201,
  );
  ok(
    await api.request('POST', `/api/external-tools/${preset.id}/secret`, owner, {
      version: preset.version,
      secret: `Bearer ${TOKEN}`,
    }),
  );
});
after(async () => {
  await forge.stop();
  await api.close();
});

describe('code-github: 대화에서 저장소 잇기 · 만들기 (2026-12-07)', () => {
  test('github_repos는 토큰으로 보이는 저장소를 등록 여부와 함께, repo_link는 등록하고 프로젝트에 바로 잇는다', async () => {
    const name = `owner1/shop-${randomUUID().slice(0, 6)}`;
    forge.repos.push(remote(name));
    const { token, projectId } = await modaTurn();

    const listed = await tool(token, 'github_repos', { query: name.slice(7) });
    assert.equal(listed.ok, true, JSON.stringify(listed.body));
    const row = (listed.body.repos as Json[]).find((r) => r.full_name === name) as Json;
    assert.equal(row.registered, false);
    assert.equal(row.repo_id, null);

    const linked = await tool(token, 'repo_link', { request_id: randomUUID(), repo: name });
    assert.equal(linked.ok, true, JSON.stringify(linked.body));
    assert.equal(linked.body.status, 'linked');
    assert.equal(linked.body.created, true);
    assert.equal(await repoOf(projectId), linked.body.repo_id);

    const again = await tool(token, 'repo_link', { request_id: randomUUID(), repo: name });
    assert.equal(again.body.status, 'same');
    assert.equal(again.body.created, false, '같은 주소는 다시 등록하지 않는다');
    const relisted = await tool(token, 'github_repos', { query: name.slice(7) });
    const known = (relisted.body.repos as Json[]).find((r) => r.full_name === name) as Json;
    assert.equal(known.repo_id, linked.body.repo_id);
  });

  test('이미 다른 저장소가 이어져 있으면 덮지 않고 요청을 남긴다: 바꿔 잇기는 Moda가 승인한다 (2026-12-10)', async () => {
    const first = `owner1/a-${randomUUID().slice(0, 6)}`;
    const second = `owner1/b-${randomUUID().slice(0, 6)}`;
    forge.repos.push(remote(first), remote(second));
    const { token, projectId } = await modaTurn();
    const a = await tool(token, 'repo_link', { request_id: randomUUID(), repo: first });
    const taken = await tool(token, 'repo_link', { request_id: randomUUID(), repo: second });
    assert.equal(taken.body.status, 'needs_approval', JSON.stringify(taken.body));
    assert.equal(taken.body.next, 'code_repo_link');
    assert.equal(await repoOf(projectId), a.body.repo_id, '그대로다');

    const asked = await tool(token, 'code_repo_link', {
      request_id: randomUUID(),
      ask_id: taken.body.ask_id,
      version: taken.body.version,
      note: '바꿔 주세요',
    });
    assert.equal(asked.ok, true, JSON.stringify(asked.body));
    await drain();
    const decided = ok(await api.get(`/api/approvals/${asked.body.approval_id}`, owner));
    assert.equal(decided.status, 'approved', '바꿔 잇기는 Moda가 승인한다');
    assert.equal(await repoOf(projectId), taken.body.repo_id);
    const card = ok(await api.get(`${BASE}/repo-asks/${taken.body.ask_id}`, owner));
    assert.equal(card.status, 'done');
    assert.equal(card.kind, 'link');
  });

  test('repo_create (비공개): Moda가 승인하고 반복 작업이 GitHub에 만들어 프로젝트에 잇는다', async () => {
    const { token, projectId } = await modaTurn();
    const name = `new-${randomUUID().slice(0, 6)}`;
    const asked = await tool(token, 'repo_create', {
      request_id: randomUUID(),
      name,
      description: '새 앱',
    });
    assert.equal(asked.ok, true, JSON.stringify(asked.body));
    assert.equal(asked.body.next, 'code_repo_create');
    const approval = await tool(token, 'code_repo_create', {
      request_id: randomUUID(),
      ask_id: asked.body.ask_id,
      version: asked.body.version,
      note: '비공개로',
    });
    assert.equal(approval.ok, true, JSON.stringify(approval.body));
    await drain();
    const decided = ok(await api.get(`/api/approvals/${approval.body.approval_id}`, owner));
    assert.equal(decided.status, 'approved', '비공개 저장소 만들기는 Moda가 승인한다');
    await runCreates();
    const made = forge.created.find((c) => c.name === name) as Json;
    assert.deepEqual(
      { private: made.private, auto_init: made.auto_init, description: made.description },
      { private: true, auto_init: true, description: '새 앱' },
    );
    const card = ok(await api.get(`${BASE}/repo-asks/${asked.body.ask_id}`, owner));
    assert.equal(card.status, 'done', JSON.stringify(card));
    assert.equal(card.repoUrl, `https://github.com/owner1/${name}`);
    assert.ok(await repoOf(projectId));

    // 이미 만든 요청을 다시 올리면 새로 만들지 않고 됐다고 답한다 (2026-12-31)
    const count = forge.created.length;
    const resent = await modaTurn(projectId);
    const redo = await tool(resent.token, 'code_repo_create', {
      request_id: randomUUID(),
      ask_id: asked.body.ask_id,
      version: asked.body.version,
    });
    await drain();
    await runCreates();
    const done = ok(await api.get(`/api/approvals/${redo.body.approval_id}`, owner));
    assert.deepEqual([done.outcome, done.outcomeError], ['done', null]);
    assert.equal(forge.created.length, count);

    const next = await modaTurn(projectId);
    const twice = await tool(next.token, 'repo_create', {
      request_id: randomUUID(),
      name: 'other',
    });
    assert.equal(twice.ok, false);
    assert.match(JSON.stringify(twice.body), /이은 저장소가 있어요/);
  });

  test('공개 저장소도 Moda가 승인한다 (2026-12-10). 비공개 능력으로 올리면 실패로 끝난다', async () => {
    const { token, projectId } = await modaTurn();
    const name = `pub-${randomUUID().slice(0, 6)}`;
    const asked = await tool(token, 'repo_create', {
      request_id: randomUUID(),
      name,
      private: false,
    });
    assert.equal(asked.body.next, 'code_repo_create_public');
    const wrong = await tool(token, 'code_repo_create', {
      request_id: randomUUID(),
      ask_id: asked.body.ask_id,
      version: asked.body.version,
    });
    assert.equal(wrong.ok, true, JSON.stringify(wrong.body));
    await drain();
    const card = ok(await api.get(`${BASE}/repo-asks/${asked.body.ask_id}`, owner));
    assert.equal(card.status, 'failed');
    assert.match(String(card.error), /code_repo_create_public으로 만들어요/);
    assert.equal(await repoOf(projectId), null);

    const again = await modaTurn(projectId);
    const pub = await tool(again.token, 'repo_create', {
      request_id: randomUUID(),
      name,
      private: false,
    });
    const right = await tool(again.token, 'code_repo_create_public', {
      request_id: randomUUID(),
      ask_id: pub.body.ask_id,
      version: pub.body.version,
    });
    assert.equal(right.ok, true, JSON.stringify(right.body));
    await drain();
    const decided = ok(await api.get(`/api/approvals/${right.body.approval_id}`, owner));
    assert.equal(decided.status, 'approved', '공개 저장소 만들기도 Moda가 승인한다');
    await runCreates();
    assert.equal((forge.created.find((c) => c.name === name) as Json).private, false);
    assert.ok(await repoOf(projectId));
  });

  test('토큰에 만들기 권한이 없으면 더할 권한을 알려 주고, 토큰 밖 저장소는 거절', async () => {
    const { token, projectId } = await modaTurn();
    forge.denyCreate = true;
    try {
      const asked = await tool(token, 'repo_create', {
        request_id: randomUUID(),
        name: `deny-${randomUUID().slice(0, 6)}`,
      });
      await tool(token, 'code_repo_create', {
        request_id: randomUUID(),
        ask_id: asked.body.ask_id,
        version: asked.body.version,
      });
      await drain();
      await runCreates();
      const card = ok(await api.get(`${BASE}/repo-asks/${asked.body.ask_id}`, owner));
      assert.equal(card.status, 'failed');
      assert.match(String(card.error), /Administration을 Read and write/);
    } finally {
      forge.denyCreate = false;
    }
    const again = await modaTurn(projectId);
    const missing = await tool(again.token, 'repo_link', {
      request_id: randomUUID(),
      repo: 'owner1/nowhere',
    });
    assert.equal(missing.ok, false);
  });

  test('방문자는 저장소 요청을 보지 못한다', async () => {
    const res = await api.request('GET', `${BASE}/repo-asks/${randomUUID()}`, TestUser.visitor);
    assert.ok([401, 403].includes(res.status), res.text);
  });
});
