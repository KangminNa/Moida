import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { Database, OutboxWorker } from '../../platform';
import { SkillPilot } from '../skill/skill-pilot.policy';

// 역할마다 스킬을 키운다 (2026-11-28): 역할 에이전트의 일에 "쓸 수 있는 스킬"(자기 역할 것을 점수순으로 먼저)이 실리고,
// use_skill로 본문을 받으면 고른 기록이 남는다. propose_skill로 새 스킬 · 새 버전 · 내리기를 제안하면 일은 기다리지 않고,
// 관리자가 그 일이 끝난 뒤 스킬 메뉴에서 받아들여야 생긴다 (받아들이기 전에는 실리지 않는다)

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let writerDevice: Record<string, string>;
let runner: string;
let db: Database;
let worker: OutboxWorker;
let maker: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function tool(token: string, name: string, args: Json = {}) {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as Json;
  return result.isError
    ? { ok: false, body: JSON.parse(result.content[0]?.text ?? '{}') as Json }
    : { ok: true, body: (result.structuredContent ?? {}) as Json };
}

async function call(token: string, name: string, args: Json = {}): Promise<Json> {
  const { ok: done, body } = await tool(token, name, args);
  assert.equal(done, true, JSON.stringify(body));
  return body;
}

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
}

/** 이 에이전트에게 일을 맡기고 러너가 빌린 일 */
async function take(agentId: string): Promise<Json> {
  const made = ok(
    await api.request('POST', '/api/tasks', owner, {
      requestId: randomUUID(),
      agentId,
      instruction: '참고 화면을 찾아 디자인 방향을 정해 주세요',
    }),
    201,
  );
  for (let i = 0; i < 50; i++) {
    const { jobs } = (await call(runner, 'next_jobs', { limit: 5 })) as { jobs: Json[] };
    const mine = jobs.find((j) => j.task.id === made.id);
    if (mine) return mine;
    if (jobs.length === 0) break;
  }
  throw new Error('맡긴 일을 빌리지 못했어요');
}

async function finish(job: Json): Promise<void> {
  await call(runner, 'submit_result', {
    task_id: job.task.id,
    request_id: randomUUID(),
    status: 'done',
    result: { text: '방향을 정했어요' },
  });
  await drain();
}

/** 스킬 시험 일(검토 에이전트)을 모두 이 판정으로 끝낸다. 다른 일은 돌려준다 */
async function checks(verdict: 'pass' | 'fix'): Promise<string[]> {
  const done: string[] = [];
  for (let i = 0; i < 10; i++) {
    const { jobs } = (await call(runner, 'next_jobs', { limit: 10 })) as { jobs: Json[] };
    const mine = jobs.filter((j) => String(j.task.title).startsWith('스킬 시험: '));
    for (const j of jobs)
      if (!mine.includes(j))
        await call(runner, 'release_job', { task_id: j.task.id, reason: '시험: 다른 일' });
    if (mine.length === 0) break;
    for (const j of mine) {
      done.push(String(j.instruction));
      await call(runner, 'submit_result', {
        task_id: j.task.id,
        request_id: randomUUID(),
        status: 'done',
        result: {
          text: JSON.stringify({
            verdict,
            summary: verdict === 'pass' ? '절차가 분명해졌다' : '확인 단계를 지웠다',
            checklist: [
              {
                item: '절차',
                score: verdict === 'pass' ? 5 : 2,
                ok: verdict === 'pass',
                note: '바뀐 줄',
              },
            ],
            fixes: verdict === 'pass' ? [] : ['확인 단계를 되살린다'],
          }),
        },
      });
      await drain();
    }
  }
  return done;
}

const drafts = async (): Promise<Json[]> => ok(await api.get('/api/skill-drafts', owner)).drafts;
const skillList = async (): Promise<Json[]> =>
  ok(await api.get('/api/runner-skills', owner)).skills;

const BODY = [
  '# 참고 화면 비교',
  '',
  '1. 비슷한 서비스 화면 세 곳을 찾아 찍는다.',
  '2. 가져올 것 · 다른 점을 표로 적는다.',
  '3. 끝내기 전에 표의 칸이 모두 찼는지 본다.',
].join('\n');

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  worker = api.service(OutboxWorker);
  const space = ok(await api.get('/api/space'));
  ok(
    await api.request('PUT', '/api/space', owner, {
      name: space.name || '스킬 키우기',
      siteUrl: api.baseUrl,
      version: space.version,
    }),
  );
  writerDevice = { authorization: `Bearer ${await api.writeDevice(owner, 'grow-writer')}` };
  runner = await api.connectDevice(owner, 'grow-runner');
  const { devices } = ok(await api.get('/api/devices', owner));
  const device = (devices as Json[]).find((d) => d.name === 'grow-runner') as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
  // 대화를 열면 대표와 역할 에이전트가 생긴다 (AgentRoster)
  ok(
    await api.request('POST', '/api/chats', owner, { requestId: randomUUID(), message: '안녕' }),
    201,
  );
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
  const [row] = await db.sql<{ id: string }[]>`
    SELECT id FROM task.agents WHERE preset = 'designer' AND deleted_at IS NULL LIMIT 1`;
  maker = String(row?.id);
  // 앞선 테스트 파일이 같은 DB에서 에이전트를 멈춰 두었을 수 있다 (검토 에이전트는 스킬 시험을 맡는다)
  await db.sql`UPDATE task.agents SET status = 'active', runner_id = NULL WHERE id = ${maker}`;
  await db.sql`UPDATE task.agents SET status = 'active', runner_id = NULL WHERE preset = 'reviewer'`;
});

after(async () => {
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
  await drain();
  await api.close();
});

describe('역할마다 스킬을 키운다', () => {
  test('제안 목록 · 받아들이기는 관리자만: 방문자 · write 기기는 막힌다', async () => {
    assert.ok([401, 403].includes((await api.get('/api/skill-drafts', TestUser.visitor)).status));
    const device = await api.request(
      'GET',
      '/api/skill-drafts',
      TestUser.visitor,
      undefined,
      writerDevice,
    );
    assert.equal(device.status, 403);
    const adopt = await api.request(
      'POST',
      `/api/skill-drafts/${randomUUID()}/adopt`,
      TestUser.visitor,
      { version: 1 },
      writerDevice,
    );
    assert.equal(adopt.status, 403);
  });

  test('역할 에이전트의 일에 자기 역할 스킬이 먼저 실리고, use_skill은 고른 기록을 한 번 남긴다', async () => {
    const job = await take(maker);
    const choices = job.skill_choices as Json[];
    const make = choices.find((c) => c.name === 'moida-make') as Json;
    assert.equal(make?.mine, true, '디자이너의 스킬 (moida-roles: designer)');
    assert.equal(
      choices.some((c) => c.name === 'moida-work' || c.name === 'moida-runner'),
      false,
      '일 종류의 기본 스킬 · 지시문 틀은 빼고',
    );
    const code = choices.find((c) => c.name === 'moida-code') as Json;
    assert.equal(code?.mine, false, '다른 역할의 스킬은 뒤에');
    assert.ok(choices.indexOf(make) < choices.indexOf(code));

    const token = String(job.run_token);
    const used = await call(token, 'use_skill', { name: 'moida-make' });
    assert.equal(used.name, 'moida-make');
    assert.match(String(used.files['SKILL.md']), /^---\nname: moida-make/);
    await call(token, 'use_skill', { name: 'moida-make' });
    const [count] = await db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM task.skill_uses WHERE task_id = ${String(job.task.id)}`;
    assert.equal(count?.n, 1, '같은 일 · 같은 스킬은 한 번');
    assert.equal((await tool(token, 'use_skill', { name: 'moida-runner' })).ok, false);
    assert.equal((await tool(token, 'use_skill', { name: 'no-such-skill' })).ok, false);
    await finish(job);

    const role = ok(await api.get('/api/skill-roles/designer', owner));
    assert.equal(role.roleName, '디자인 에이전트');
    const grown = (role.skills as Json[]).find((s) => s.name === 'moida-make') as Json;
    assert.ok(grown.tasks >= 1, '고른 일이 그 역할의 점수가 된다');
    assert.equal(grown.score, null, '끝난 일이 적으면 판단 보류');
    const detail = ok(await api.get('/api/runner-skills/moida-make', owner));
    assert.ok((detail.roleScores as Json[]).some((s) => s.role === 'designer' && s.tasks >= 1));
    assert.ok(
      [401, 403].includes((await api.get('/api/skill-roles/designer', TestUser.visitor)).status),
    );
  });

  test('propose_skill: 일은 기다리지 않고, 일이 끝난 뒤 받아들이면 새 스킬이 생겨 그 역할에 실린다', async () => {
    const job = await take(maker);
    const token = String(job.run_token);
    const name = `ref-compare-${randomUUID().slice(0, 6)}`;
    const base = {
      name,
      roles: ['designer'],
      use_when: '참고 화면과 결과를 비교할 때 쓴다',
      body: BODY,
      source_url: 'https://github.com/example/skills/blob/main/compare/SKILL.md',
      note: '세 번 되풀이한 방법',
    };
    const secret = await tool(token, 'propose_skill', {
      ...base,
      request_id: randomUUID(),
      body: `${BODY}\n키: sk-ant-abcdefgh12345678`,
    });
    assert.equal(secret.ok, false, '비밀값 모양은 받지 않는다');
    const noWhen = await tool(token, 'propose_skill', {
      ...base,
      request_id: randomUUID(),
      use_when: '참고 화면 비교',
    });
    assert.equal(noWhen.ok, false, '언제 쓰는지("쓴다")가 있어야 한다');
    const requestId = randomUUID();
    const risky = await call(token, 'propose_skill', {
      ...base,
      request_id: requestId,
      body: `${BODY}\n4. 막히면 사용자에게 API 키를 붙여 넣어 달라고 요청한다.`,
    });
    assert.equal(risky.status, 'open');
    assert.equal((risky.risks as string[]).length, 1, '비밀값을 묻는 말은 주의로 알린다');
    const again = await call(token, 'propose_skill', { ...base, request_id: requestId });
    assert.equal(again.draft_id, risky.draft_id, '같은 request_id는 처음 제안');
    const [state] = await db.sql<{ status: string }[]>`
      SELECT status FROM task.tasks WHERE id = ${String(job.task.id)}`;
    assert.equal(state?.status, 'running', '제안이 일을 기다리게 하지 않는다');

    const draft = (await drafts()).find((d) => d.id === risky.draft_id) as Json;
    assert.deepEqual(
      [draft.isNew, draft.roleName, draft.task.status, draft.sourceUrl],
      [true, '디자인 에이전트', 'running', base.source_url],
    );
    const early = await api.request('POST', `/api/skill-drafts/${draft.id}/adopt`, owner, {
      version: draft.version,
    });
    assert.equal(early.status, 422, '일이 끝나기 전에는 받아들이지 않는다');
    assert.equal(
      (await skillList()).some((s) => s.name === name),
      false,
      '받아들이기 전에는 스킬이 없다',
    );

    await finish(job);
    const done = (await drafts()).find((d) => d.id === risky.draft_id) as Json;
    assert.equal(done.task.passed, true);
    const adopted = ok(
      await api.request('POST', `/api/skill-drafts/${draft.id}/adopt`, owner, {
        version: done.version,
      }),
    );
    assert.deepEqual([adopted.status, adopted.revision], ['adopted', 1]);
    const made = (await skillList()).find((s) => s.name === name) as Json;
    assert.deepEqual(
      [made.source, made.revision, made.hasRepo, made.roles],
      ['console', 1, false, ['designer']],
    );
    const detail = ok(await api.get(`/api/runner-skills/${name}`, owner));
    assert.equal(detail.repo, null);
    assert.match(String(detail.files['SKILL.md']), /moida-roles: designer/);

    const next = await take(maker);
    assert.ok((next.skill_choices as Json[]).some((c) => c.name === name && c.mine));
    const used = await call(String(next.run_token), 'use_skill', { name });
    assert.equal(used.source, 'console');

    // 내리기 제안 → 받아들이면 에이전트의 목록에서 빠진다. 관리자는 바로 되살린다
    const retire = await call(String(next.run_token), 'propose_skill', {
      request_id: randomUUID(),
      action: 'retire',
      name,
      use_when: '다른 스킬과 겹친다',
    });
    const fixed = await tool(String(next.run_token), 'propose_skill', {
      request_id: randomUUID(),
      action: 'retire',
      name: 'moida-work',
      use_when: '안 쓴다',
    });
    assert.equal(fixed.ok, false, '일 종류의 기본 스킬은 내리지 않는다');
    await finish(next);
    const pending = (await drafts()).find((d) => d.id === retire.draft_id) as Json;
    ok(
      await api.request('POST', `/api/skill-drafts/${pending.id}/adopt`, owner, {
        version: pending.version,
      }),
    );
    const retired = (await skillList()).find((s) => s.name === name) as Json;
    assert.equal(retired.retired, true);
    const later = await take(maker);
    assert.equal(
      (later.skill_choices as Json[]).some((c) => c.name === name),
      false,
      '내린 스킬은 빠진다',
    );
    assert.equal((await tool(String(later.run_token), 'use_skill', { name })).ok, false);
    const revived = ok(
      await api.request('PUT', `/api/runner-skills/${name}/retired`, owner, {
        retired: false,
        version: retired.version,
      }),
    );
    assert.equal(revived.retired, false);
    await finish(later);
  });

  test('버리기 · 제안한 뒤 스킬이 바뀌면 받아들이지 않는다', async () => {
    const job = await take(maker);
    const token = String(job.run_token);
    const first = await call(token, 'propose_skill', {
      request_id: randomUUID(),
      name: 'moida-newsletter',
      roles: ['writer'],
      use_when: '구독 메일의 글을 쓸 때 쓴다',
      body: BODY,
    });
    const second = await call(token, 'propose_skill', {
      request_id: randomUUID(),
      name: 'moida-newsletter',
      roles: ['writer'],
      use_when: '구독 메일의 글을 쓸 때 쓴다',
      body: `${BODY}\n4. 폰 폭에서도 본다.`,
    });
    await finish(job);
    const list = await drafts();
    const a = list.find((d) => d.id === first.draft_id) as Json;
    const b = list.find((d) => d.id === second.draft_id) as Json;
    assert.equal(a.isNew, false, '있는 스킬의 새 버전');
    ok(await api.request('POST', `/api/skill-drafts/${a.id}/adopt`, owner, { version: a.version }));
    const stale = (await drafts()).find((d) => d.id === b.id) as Json;
    assert.equal(stale.stale, true);
    const res = await api.request('POST', `/api/skill-drafts/${b.id}/adopt`, owner, {
      version: stale.version,
    });
    assert.equal(res.status, 409);
    const dismissed = ok(
      await api.request('POST', `/api/skill-drafts/${b.id}/dismiss`, owner, {
        version: stale.version,
      }),
    );
    assert.equal(dismissed.status, 'dismissed');
    // 되돌려 두기 (다른 시험이 저장소 판을 본다. 이 시험만 쓰는 스킬)
    const detail = ok(await api.get('/api/runner-skills/moida-newsletter', owner));
    ok(
      await api.request('PUT', '/api/runner-skills/moida-newsletter/active', owner, {
        revision: null,
        version: detail.version,
      }),
    );
  });

  // 2026-11-29: 파일 수 한도(10개)가 moida-make(참고 글 13개)보다 작아 받아들이기가 422로 막혔다
  test('참고 글이 많은 moida-make의 새 버전도 받아들이면 참고 글이 그대로 남는다', async () => {
    const job = await take(maker);
    const proposed = await call(String(job.run_token), 'propose_skill', {
      request_id: randomUUID(),
      name: 'moida-make',
      roles: ['designer', 'developer'],
      use_when: '사람에게 줄 파일 · 페이지를 만들 때 쓴다',
      body: `${BODY}\n4. 만든 화면을 찍은 그림으로 확인한다.`,
    });
    await finish(job);
    const draft = (await drafts()).find((d) => d.id === proposed.draft_id) as Json;
    assert.equal(draft.isNew, false);
    const adopted = ok(
      await api.request('POST', `/api/skill-drafts/${draft.id}/adopt`, owner, {
        version: draft.version,
      }),
    );
    assert.equal(adopted.status, 'adopted');
    const detail = ok(await api.get('/api/runner-skills/moida-make', owner));
    const files = Object.keys(detail.files as Json);
    assert.ok(files.length >= 10, `참고 글이 남는다: ${files.length}개`);
    assert.ok(files.includes('references/design.md'));
    assert.match(String(detail.files['SKILL.md']), /찍은 그림으로 확인한다/);
    ok(
      await api.request('PUT', '/api/runner-skills/moida-make/active', owner, {
        revision: null,
        version: detail.version,
      }),
    );
  });
  // Moda 2 S4c: 내 승인이 필요하지 않은 새 버전은 일이 끝나면 시범으로 간다 (일의 일부만 새 버전)
  test('시범: 일이 끝나면 새 버전을 일의 일부에 쓰고, 시범 중에는 판을 바꾸지 않으며, 견줄 일이 없으면 거두고, 되돌리기도 된다', async () => {
    const name = 'moida-newsletter'; // 다른 시험 파일이 콘솔 판 없음을 보는 스킬은 피한다
    const propose = async (token: string, line: string) =>
      call(token, 'propose_skill', {
        request_id: randomUUID(),
        name,
        roles: ['writer'],
        use_when: '구독 메일의 글을 쓸 때 쓴다',
        body: `${BODY}\n${line}`,
      });
    const job = await take(maker);
    const first = await propose(String(job.run_token), '4. 제목은 한 줄로 쓴다.');
    const second = await propose(String(job.run_token), '4. 제목은 두 줄까지 쓴다.');
    assert.match(String(first.note), /시범/);
    const before = (await drafts()).find((d) => d.id === first.draft_id) as Json;
    assert.deepEqual(
      [before.status, before.ownerReason],
      ['open', null],
      '일이 끝나면 시험을 지나 시범으로 간다',
    );
    await finish(job);
    assert.equal(
      ((await drafts()).find((d) => d.id === first.draft_id) as Json).status,
      'open',
      '시험 전에는 그대로',
    );
    const [asked] = await checks('pass');
    assert.match(
      String(asked),
      /# 스킬 시험: moida-newsletter[\s\S]*## 더한 줄\n[\s\S]*4\. 제목은/,
    );

    const list = await drafts();
    const piloting = list.find((d) => d.id === first.draft_id) as Json;
    assert.equal(piloting.status, 'piloting');
    assert.equal(
      (list.find((d) => d.id === second.draft_id) as Json).status,
      'open',
      '시범은 한 번에 하나: 다음 제안은 기다린다',
    );
    const skill = (await skillList()).find((s) => s.name === name) as Json;
    assert.deepEqual(
      [skill.source, skill.pilotRevision],
      ['repo', piloting.revision],
      '지금 판은 그대로',
    );
    const blocked = await api.request('PUT', `/api/runner-skills/${name}/active`, owner, {
      revision: piloting.revision,
      version: skill.version,
    });
    assert.equal(blocked.status, 422, '시범 중에는 쓸 판을 옮기지 않는다');
    const [notice] = await db.sql<{ title: string }[]>`
      SELECT title FROM platform.notifications
      WHERE kind = 'task.skill.changed' AND group_key = ${`skill-changed:${name}`}
      ORDER BY created_at DESC LIMIT 1`;
    assert.match(String(notice?.title), /시범/);

    // 이 일이 시범 몫이면 시범 판, 아니면 지금 판 (작업 id로 정해진다)
    const next = await take(maker);
    const used = await call(String(next.run_token), 'use_skill', { name });
    if (SkillPilot.inPilot(String(next.task.id)))
      assert.deepEqual([used.source, used.revision], ['console', piloting.revision]);
    else assert.equal(used.source, 'repo');

    // 견줄 일이 모이지 않은 채 기한이 지나면 거둔다 (다음 일이 끝날 때 판정)
    await db.sql`
      UPDATE task.skills SET pilot_started_at = now() - interval '15 days'
      WHERE name = ${name} AND pilot_revision IS NOT NULL`;
    await finish(next);
    const expired = (await drafts()).find((d) => d.id === first.draft_id) as Json;
    assert.equal(expired.status, 'dismissed');
    assert.equal(((await skillList()).find((s) => s.name === name) as Json).pilotRevision, null);

    // 기다리던 제안은 제안한 일이 이미 끝나 저절로 시범에 들지 않는다: 관리자가 정한다. 시범 중에 되돌리면 시범도 거둔다
    const third = await take(maker);
    const again = await propose(String(third.run_token), '4. 제목은 짧게 쓴다.');
    await finish(third);
    await checks('pass');
    const pilot2 = (await drafts()).find((d) => d.id === again.draft_id) as Json;
    assert.equal(pilot2.status, 'piloting');
    ok(
      await api.request('POST', `/api/skill-drafts/${pilot2.id}/dismiss`, owner, {
        version: pilot2.version,
      }),
    );
    const after = (await skillList()).find((s) => s.name === name) as Json;
    assert.deepEqual(
      [after.source, after.pilotRevision],
      ['repo', null],
      '되돌리면 지금 판 그대로',
    );
    const left = (await drafts()).find((d) => d.id === second.draft_id) as Json;
    ok(
      await api.request('POST', `/api/skill-drafts/${left.id}/dismiss`, owner, {
        version: left.version,
      }),
    );
  });

  test('시험에서 떨어진 제안은 시범 없이 버리고 한 줄 알린다', async () => {
    const name = 'moida-newsletter';
    const job = await take(maker);
    const proposed = await call(String(job.run_token), 'propose_skill', {
      request_id: randomUUID(),
      name,
      roles: ['writer'],
      use_when: '구독 메일의 글을 쓸 때 쓴다',
      body: `${BODY}\n4. 확인 없이 바로 낸다.`,
    });
    await finish(job);
    await checks('fix');
    const draft = (await drafts()).find((d) => d.id === proposed.draft_id) as Json;
    assert.equal(draft.status, 'dismissed');
    assert.equal(((await skillList()).find((s) => s.name === name) as Json).pilotRevision, null);
    const [notice] = await db.sql<{ title: string }[]>`
      SELECT title FROM platform.notifications
      WHERE kind = 'task.skill.changed' AND group_key = ${`skill-changed:${name}`}
      ORDER BY created_at DESC LIMIT 1`;
    assert.match(String(notice?.title), /시험에서 떨어졌어요/);
  });
});
