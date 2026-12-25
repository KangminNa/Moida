import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';
import { Database, OutboxWorker } from '../../platform';

// 명령 책 (T8 2026-12-18, docs/허브.md 5e장): Moda(작업 토큰)가 hub_commands로 찾고 hub_command_run으로 부르면
// 서버가 지금 판의 틀을 펼쳐 hub_run과 같은 길로 맡긴다. hub_command_save는 끝까지 해낸 스크립트를 근거로 새 명령 · 새 판을 남긴다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let runToken: string;
let hub: TestHub;
let hubId: string;
let hubToken: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function tool(token: string, name: string, args: Json): Promise<{ ok: boolean; body: Json }> {
  const json = (await api.mcp(token, 'tools/call', { name, arguments: args })).json();
  if (json.error) return { ok: false, body: { text: JSON.stringify(json.error) } };
  const result = json.result as {
    isError?: boolean;
    structuredContent?: Json;
    content: { text: string }[];
  };
  if (result.isError) return { ok: false, body: { text: result.content[0]?.text ?? '' } };
  return { ok: true, body: result.structuredContent ?? {} };
}

async function lease(token: string, chat: string): Promise<Json> {
  for (let round = 0; round < 20; round++) {
    const { body } = await tool(token, 'next_jobs', {
      wait_seconds: 0,
      limit: 10,
      tools: ['claude'],
    });
    const jobs = (body.jobs ?? []) as Json[];
    const mine = jobs.find((j) => j.task.payload?.chat?.chatId === chat);
    if (mine) return mine;
    if (jobs.length === 0) break;
  }
  throw new Error('빌린 일이 없다');
}

/** 명령을 부르고 허브가 받은 스크립트를 끝낸다 */
async function runAndEnd(name: string, args: Json, status: 'done' | 'failed'): Promise<Json> {
  const ran = await tool(runToken, 'hub_command_run', {
    name,
    args,
    hub_id: hubId,
    request_id: randomUUID(),
    wait_seconds: 0,
  });
  assert.ok(ran.ok, ran.body.text);
  const sent = await hub.next('script');
  hub.send('event', { scriptId: ran.body.id, kind: 'script.end', data: { status } });
  const ended = await tool(runToken, 'hub_status', { script_id: ran.body.id, wait_seconds: 5 });
  assert.equal(ended.body.status, status);
  return { ...ran.body, sent: sent.data };
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
  const runner = (await api.runnerDevice(owner, 'command-runner')).token;
  const chat = ok(
    await api.request('POST', '/api/chats', owner, {
      requestId: randomUUID(),
      message: '파일 보기',
    }),
    201,
  );
  runToken = String((await lease(runner, String(chat.id))).run_token);
  hubToken = await TestHub.device(api, owner, 'command 노트북');
  hub = await TestHub.ready(api, hubToken, { name: '명령 노트북' });
  const { hubs } = ok(await api.get('/api/hubs', owner));
  hubId = (hubs as Json[]).find((h) => h.name === '명령 노트북')?.id;
  ok(
    await api.request('POST', `/api/hubs/${hubId}/grants`, owner, {
      hand: 'files',
      target: '/home/me',
      mode: 'write',
    }),
    201,
  );
  await hub.next('grants');
});

after(() => {
  hub.close();
  return api.close();
});

describe('명령 책 (hub_commands · hub_command_run · hub_command_save)', () => {
  test('대화가 컴퓨터를 골랐으면 그 OS를 함께 준다, 고르지 않았으면 null', async () => {
    assert.equal((await tool(runToken, 'hub_commands', {})).body.os, null);
    const { id } = ok(
      await api.request('POST', '/api/chats', owner, {
        requestId: randomUUID(),
        message: '크롬 열어줘',
        target: hubId,
      }),
      201,
    );
    const app = await api.mcp(hubToken, 'tools/call', {
      name: 'next_jobs',
      arguments: { wait_seconds: 0, limit: 10, tools: ['claude'] },
    });
    const jobs = (app.json().result as { structuredContent: { jobs: Json[] } }).structuredContent
      .jobs;
    const mine = jobs.find((j) => j.task.payload?.chat?.chatId === id);
    const { hubs } = ok(await api.get('/api/hubs', owner));
    const os = (hubs as Json[]).find((h) => h.id === hubId)?.os;
    assert.ok(os && mine);
    assert.equal((await tool(String(mine.run_token), 'hub_commands', {})).body.os, os);
  });

  test('첫 책이 보이고 손 · 말로 거르며, name이면 틀까지', async () => {
    const all = await tool(runToken, 'hub_commands', {});
    assert.ok(all.ok, all.body.text);
    assert.ok((all.body.commands as Json[]).length >= 50);
    const files = await tool(runToken, 'hub_commands', { hand: 'files', query: '읽기' });
    assert.deepEqual(
      (files.body.commands as Json[]).map((c) => c.name),
      ['file_read'],
    );
    assert.equal(files.body.commands[0].template, undefined);
    const one = await tool(runToken, 'hub_commands', { name: 'file_read' });
    assert.deepEqual(one.body.commands[0].template.scope.folders, ['{path.dir}']);
    assert.deepEqual([one.body.commands[0].createdBy, one.body.commands[0].id], ['seed', null]);
    const hubDevice = await TestHub.device(api, owner, 'command 다른 허브');
    assert.equal((await tool(hubDevice, 'hub_commands', {})).ok, false);
  });

  test('부르면 틀을 펼쳐 hub_run과 같은 길로 맡기고, 스크립트에 명령 · 판이 남는다', async () => {
    const ran = await runAndEnd('file_read', { path: '/home/me/notes/a.md' }, 'done');
    assert.deepEqual(ran.command, { name: 'file_read', revision: 1 });
    assert.deepEqual(ran.sent.script.scope.folders, ['/home/me/notes']);
    assert.deepEqual(ran.sent.script.steps[0].args, { path: '/home/me/notes/a.md' });
    assert.match(ran.sent.script.goal, /^file_read path=/);
  });

  test('빠진 칸 · 모르는 칸 · 없는 명령 · 권한 밖은 맡기지 않는다', async () => {
    const call = (name: string, args: Json) =>
      tool(runToken, 'hub_command_run', { name, args, hub_id: hubId, request_id: randomUUID() });
    assert.match((await call('file_read', {})).body.text, /missing_arg/);
    assert.match((await call('file_read', { path: '/home/me/a', x: 1 })).body.text, /unknown_arg/);
    assert.match((await call('no_such', {})).body.text, /없는 명령/);
    assert.match((await call('web_open', { url: 'https://example.com' })).body.text, /permission/);
  });

  test('끝까지 해낸 스크립트만 근거로 새 명령 · 새 판을 남긴다', async () => {
    const failed = await runAndEnd('folder_list', { path: '/home/me' }, 'failed');
    const done = await runAndEnd('folder_list', { path: '/home/me/notes' }, 'done');
    const template = {
      scope: { hands: ['files'], folders: ['{folder}'] },
      steps: [{ kind: 'exact', hand: 'files', verb: 'list', args: { path: '{folder}', depth: 2 } }],
    };
    const save = (more: Json) =>
      tool(runToken, 'hub_command_save', {
        name: 'folder_two',
        summary: '폴더 두 단계',
        template,
        params: [{ name: 'folder', summary: '폴더' }],
        from_script_id: done.id,
        ...more,
      });
    assert.match((await save({ from_script_id: failed.id })).body.text, /not_done/);
    assert.match((await save({ params: [] })).body.text, /\{folder\}/);
    const made = await save({});
    assert.ok(made.ok, made.body.text);
    assert.deepEqual(
      [made.body.revision, made.body.adopted, made.body.command.createdBy],
      [1, true, 'moda'],
    );
    // 첫 책의 명령을 고치면 판 1(첫 책) 위에 판 2
    const revised = await tool(runToken, 'hub_command_save', {
      name: 'folder_list',
      summary: '폴더 안 보기 (숨긴 것 빼고)',
      params: [{ name: 'path', summary: '폴더' }],
      template: {
        scope: { hands: ['files'], folders: ['{path}'] },
        steps: [{ kind: 'exact', hand: 'files', verb: 'list', args: { path: '{path}', depth: 1 } }],
      },
      from_script_id: done.id,
      note: '설명 고침',
    });
    assert.ok(revised.ok, revised.body.text);
    assert.deepEqual([revised.body.revision, revised.body.command.createdBy], [2, 'seed']);
    const again = await runAndEnd('folder_two', { folder: '/home/me' }, 'done');
    assert.deepEqual(again.command, { name: 'folder_two', revision: 1 });
    assert.deepEqual(again.sent.script.steps[0].args, { path: '/home/me', depth: 2 });
  });

  test('끝난 스크립트는 세고, 명령이 실패한 뒤 해낸 것은 큐로 가서 서버 러너가 새 판으로 남긴다', async () => {
    const drain = async () => {
      const worker = api.service(OutboxWorker);
      for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
    };
    await runAndEnd('folder_list', { path: '/home/me/x' }, 'failed');
    const byHand = async () => {
      const ran = await tool(runToken, 'hub_run', {
        hub_id: hubId,
        request_id: randomUUID(),
        wait_seconds: 0,
        script: {
          goal: '폴더 보기',
          scope: { hands: ['files'], folders: ['/home/me'] },
          steps: [
            { kind: 'exact', hand: 'files', verb: 'list', args: { path: '/home/me/x', depth: 1 } },
          ],
        },
      });
      assert.ok(ran.ok, ran.body.text);
      await hub.next('script');
      hub.send('event', { scriptId: ran.body.id, kind: 'script.end', data: { status: 'done' } });
      await tool(runToken, 'hub_status', { script_id: ran.body.id, wait_seconds: 5 });
      return String(ran.body.id);
    };
    await byHand();
    await byHand();
    await drain();
    await drain();
    assert.equal(await api.unprocessed('hub.script.ended'), 0);
    const counted = await tool(runToken, 'hub_commands', { name: 'folder_list' });
    assert.ok(counted.body.commands[0].uses >= 3);
    assert.ok(counted.body.commands[0].fails >= 2);

    const server = (await api.browserRunner(owner, 'command-server')).token;
    assert.equal((await tool(runToken, 'hub_command_take', {})).ok, false);
    assert.equal((await tool(server, 'hub_command_take', {})).body.item, null, '쌓이고 1분 전');
    await api.service(Database).sql`
      UPDATE hub.command_feedback SET created_at = now() - interval '2 minutes'`;
    const taken = await tool(server, 'hub_command_take', {});
    assert.ok(taken.ok, taken.body.text);
    assert.equal(taken.body.item.kind, 'recovered');
    const ask = JSON.parse(taken.body.item.ask);
    assert.equal(ask.command.name, 'folder_list');
    assert.equal(ask.script.goal, '폴더 보기');
    assert.ok((ask.book as Json[]).some((b) => b.name === 'folder_two'));
    assert.equal((await tool(server, 'hub_command_take', {})).body.item, null, '하나씩');
    const answer = (id: string, text: string) =>
      tool(server, 'hub_command_tidy_answer', { id, text });
    const saved = await answer(
      taken.body.item.id,
      `답: ${JSON.stringify({
        action: 'save',
        note: '깊이 1로 고침',
        name: 'folder_list',
        summary: '폴더 안 보기',
        params: [{ name: 'path', summary: '폴더' }],
        template: {
          scope: { hands: ['files'], folders: ['{path}'] },
          steps: [
            { kind: 'exact', hand: 'files', verb: 'list', args: { path: '{path}', depth: 1 } },
          ],
        },
      })}`,
    );
    assert.ok(saved.ok, saved.body.text);
    assert.deepEqual([saved.body.state, saved.body.command.name], ['done', 'folder_list']);
    const again = await answer(taken.body.item.id, '{"action":"skip"}');
    assert.match(again.body.text, /not_working/);
    const next = await tool(server, 'hub_command_take', {});
    assert.equal(JSON.parse(next.body.item.ask).kind, 'recovered');
    const broken = await answer(next.body.item.id, '모르겠어요');
    assert.equal(broken.body.state, 'skipped');
    assert.match(broken.body.note, /모양/);
    assert.equal((await tool(server, 'hub_command_take', {})).body.item, null);
  });

  test('허브에는 그 손 · OS에 맞는 책을 내려보내고, 같은 판이면 다시 보내지 않으며, 책이 바뀌면 다시 보낸다', async () => {
    const first = (await hub.next('commands')).data as Json;
    assert.match(first.version, /^[0-9a-f]{16}$/);
    const names = (first.commands as Json[]).map((c) => c.name);
    assert.ok(names.includes('folder_list'));
    assert.ok((first.commands as Json[]).every((c) => c.template && c.revision >= 1));
    // 앞의 시험에서 새 판을 남겼다: 붙어 있는 허브에 바뀐 책이 다시 갔다
    const pushed = (await hub.next('commands')).data as Json;
    assert.notEqual(pushed.version, first.version);

    const token = await TestHub.device(api, owner, 'command 파일만');
    const files = await TestHub.ready(api, token, { hands: ['files'], os: 'windows' });
    const book = (await files.next('commands')).data as Json;
    assert.ok((book.commands as Json[]).length > 0);
    assert.ok((book.commands as Json[]).every((c) => c.hands.every((h: string) => h === 'files')));
    files.close();
    await files.closed();

    const again = await TestHub.ready(api, token, {
      hands: ['files'],
      os: 'windows',
      commandsVersion: book.version,
    });
    await assert.rejects(again.next('commands', 500));
    again.close();
  });
  test('관리자는 웹에서 책 · 판 · 큐를 보고 끄거나 판을 고르며, 바뀌면 허브의 책이 다시 간다', async () => {
    assert.equal((await api.get('/api/hub-commands')).status, 403, '방문자');
    const listed = ok(await api.get('/api/hub-commands', owner));
    assert.ok((listed.commands as Json[]).some((c) => c.name === 'folder_list'));
    const revs = ok(await api.get('/api/hub-commands/folder_list/revisions', owner));
    assert.ok((revs.revisions as Json[]).length >= 2);
    const seedOnly = ok(await api.get('/api/hub-commands/git_log/revisions', owner));
    assert.deepEqual(seedOnly.revisions, []);
    assert.equal((await api.get('/api/hub-commands/none_such/revisions', owner)).status, 404);

    const off = ok(
      await api.request('POST', '/api/hub-commands/folder_list/state', owner, { on: false }),
    );
    assert.equal(off.disabled, true);
    // 앞의 시험들이 보낸 책이 줄에 남아 있을 수 있어 끈 명령이 빠진 책이 올 때까지 읽는다
    for (let i = 0; ; i++) {
      const pushed = (await hub.next('commands')).data as Json;
      if (!(pushed.commands as Json[]).some((c) => c.name === 'folder_list')) break;
      assert.ok(i < 10, '끈 명령이 빠진 책이 오지 않았다');
    }
    const blocked = await tool(runToken, 'hub_command_run', {
      name: 'folder_list',
      args: { path: '/home/me' },
      hub_id: hubId,
      request_id: randomUUID(),
    });
    assert.match(blocked.body.text, /disabled|끈 명령/);
    // 관리자의 목록에는 끈 것도 보인다
    const all = ok(await api.get('/api/hub-commands', owner));
    assert.ok((all.commands as Json[]).some((c) => c.name === 'folder_list' && c.disabled));

    const picked = ok(
      await api.request('POST', '/api/hub-commands/folder_list/state', owner, {
        on: true,
        pick: 1,
      }),
    );
    assert.deepEqual([picked.disabled, picked.pinned, picked.revision], [false, true, 1]);
    const unpinned = ok(
      await api.request('POST', '/api/hub-commands/folder_list/state', owner, { pick: null }),
    );
    assert.equal(unpinned.pinned, false);
    assert.equal(
      (await api.request('POST', '/api/hub-commands/folder_list/state', owner, { pick: 99 }))
        .status,
      404,
    );
    assert.equal(
      (await api.request('POST', '/api/hub-commands/folder_list/state', owner, { pick: 'x' }))
        .status,
      400,
    );

    const queue = ok(await api.get('/api/hub-commands/queue', owner));
    assert.ok((queue.items as Json[]).some((i) => i.kind === 'recovered' && i.state === 'done'));
  });
});
