import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { Job } from './job';
import { JobContext } from './job-context';
import { Json } from './json';
import type { ChooseFor } from './session-chooser';
import { REPO_PROMPTS } from './testing/repo-prompts';

// 미리 계획 (C2): 새 대화 회차면 CLI 앞에서 session_plan을 한 번 부르고 묶음 글을 지시문에 붙인다.
// 답글 · 대화 아닌 일은 부르지 않고, 늦거나 실패하거나 비면 그대로 둔다
const job = (payload: object, instruction = '시간 로그 정리해줘'): Job =>
  Job.from(
    Json.of({
      task: { id: 'task-1', kind: 'general', title: '대화', payload },
      instruction,
      agent: { name: 'Moda', role: '', tool: 'claude' },
      run_token: 'run-token',
    }),
  );

describe('JobContext', () => {
  let server: Server;
  let url = '';
  let answer: () => object | null = () => ({ text: '' });
  const asked: { name: string; args: Record<string, unknown>; auth: string }[] = [];

  before(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => {
        body += c;
      });
      req.on('end', () => {
        const { id, params } = JSON.parse(body);
        asked.push({
          name: params.name,
          args: params.arguments,
          auth: req.headers.authorization ?? '',
        });
        const content = answer();
        if (content === null) return; // 답하지 않는다 (2초 마감)
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ jsonrpc: '2.0', id, result: { structuredContent: content } }));
      });
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;
  });
  after(async () => {
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  });

  const stop = new AbortController().signal;

  test('되풀이된 지적은 따로 읽어 붙인다. 규칙이 없거나 옛 서버면 그대로', async () => {
    asked.length = 0;
    answer = () => ({ text: '', rules: [{ rule: '한국어로 답한다' }, { rule: '짧게' }] });
    const given = job({ chat: { chatId: 'c1', turn: 2, workDir: '/home/me/app' } });
    const out = await JobContext.PLAIN.context(given, url, stop);
    assert.deepEqual(asked.find((a) => a.name === 'session_rules')?.args, { cwd: '/home/me/app' });
    const prompt = out.prompt(REPO_PROMPTS, true);
    assert.match(prompt, /# 사용자가 되풀이해 말한 것[\s\S]*- 한국어로 답한다\n- 짧게/);
    answer = () => ({ text: '' });
    assert.equal(await JobContext.PLAIN.context(given, url, stop), given);
    asked.length = 0;
    await JobContext.PLAIN.context(job({}), url, stop);
    assert.deepEqual(asked, []);
  });

  test('새 회차면 작업 토큰으로 session_plan을 부르고 묶음을 지시문에 붙인다', async () => {
    asked.length = 0;
    answer = () => ({ planId: 'p1', text: '- 시간 로그 · 회차 3 session_id=s1 from=10 to=40' });
    const given = job({ chat: { chatId: 'c1', turn: 2, workDir: '/home/me/app' } });
    const out = await JobContext.before(given, url, stop);
    assert.notEqual(out, given);
    assert.deepEqual(asked[0], {
      name: 'session_plan',
      args: { request: '시간 로그 정리해줘', for: 'chat', cwd: '/home/me/app' },
      auth: 'Bearer run-token',
    });
    const prompt = out.prompt(REPO_PROMPTS, true);
    assert.match(prompt, /# 지난 세션에서 고른 구간/);
    assert.match(prompt, /session_id=s1 from=10 to=40/);
    assert.match(prompt, /지금 할 일이 아닙니다/);
    assert.doesNotMatch(given.prompt(REPO_PROMPTS, true), /지난 세션에서 고른 구간/);
  });

  test('사람이 @로 넣은 세션은 pins로 함께 보낸다 (C4a)', async () => {
    asked.length = 0;
    answer = () => ({ planId: 'p2', text: '## 지금 잇는 것' });
    const S = '0190a000-0000-7000-8000-00000000000a';
    const given = job({
      chat: { chatId: 'c1', turn: 3 },
      refs: [
        { kind: 'session', id: S, title: '로그인 고치기', private: true, n: 4 },
        { kind: 'session', id: '0190a000-0000-7000-8000-00000000000b', title: '', private: true },
      ],
    });
    await JobContext.before(given, url, stop);
    assert.deepEqual(asked[0]?.args.pins, [`${S}#4`, '0190a000-0000-7000-8000-00000000000b']);
  });

  test('빠른 모델이 고른 회차는 chosen으로, 고르지 못했으면(null) 점수로 (C5a)', async () => {
    asked.length = 0;
    answer = () => ({ planId: 'p3', text: '## 지금 잇는 것' });
    const given = job({ chat: { chatId: 'c1', turn: 4 } });
    const chosen = [{ session_id: 's1', n: 3, role: 'now', why: '까닭' }];
    await JobContext.before(given, url, stop, {
      choose: async () => ({ turns: chosen, reading: '' }),
    });
    await JobContext.before(given, url, stop, {
      choose: async () => ({ turns: [], reading: '' }),
    });
    await JobContext.before(given, url, stop, { choose: async () => null });
    assert.deepEqual(
      asked.map((a) => a.args.chosen),
      [chosen, [], undefined],
    );
  });

  test('앞 두 회차의 말과 답을 고르는 모델에 주고, 푼 뜻은 reading으로 남긴다 (Q1)', async () => {
    asked.length = 0;
    answer = () => ({ planId: 'p4', text: '## 정한 것' });
    const history = [
      { from: 'title', text: '1회차 · 옛말 · done' },
      { from: 'owner', text: '첫 말' },
      { from: 'agent', text: '첫 답' },
      { from: 'owner', text: '알림은 어디로 와?' },
      { from: 'agent', text: '가'.repeat(900) },
      { from: 'owner', text: '셋째 말' },
      { from: 'agent', text: '셋째 답' },
    ];
    const given = job({ chat: { chatId: 'c1', turn: 5, history } }, '그건 왜 없앴더라?');
    let before: ChooseFor['before'];
    await JobContext.before(given, url, stop, {
      choose: async (of) => {
        before = of.before;
        return { turns: [], reading: '알림을 왜 없앴는지' };
      },
    });
    assert.deepEqual(before, [
      ['owner', '알림은 어디로 와?'],
      ['agent', `${'가'.repeat(400)}…`],
      ['owner', '셋째 말'],
      ['agent', '셋째 답'],
    ]);
    assert.deepEqual([asked[0]?.args.reading, asked[0]?.args.chosen], ['알림을 왜 없앴는지', []]);
  });

  test('고른 것이 없거나 서버가 실패하면 그대로', async () => {
    answer = () => ({ planId: null, text: '' });
    const given = job({ chat: { chatId: 'c1', turn: 1 } });
    assert.equal(await JobContext.before(given, url, stop), given);
    assert.equal(await JobContext.before(given, 'http://127.0.0.1:1/mcp', stop), given);
  });

  test('정한 시간 안에 답이 없으면 기다리지 않고 그대로', async () => {
    answer = () => null;
    const given = job({ chat: { chatId: 'c1', turn: 1 } });
    const started = Date.now();
    assert.equal(await JobContext.before(given, url, stop), given);
    assert.ok(Date.now() - started < JobContext.WAIT_MS + 1000);
  });

  test('답글 · 대화 아닌 일 · 빈 말은 부르지 않는다', async () => {
    asked.length = 0;
    answer = () => ({ text: '고름' });
    for (const given of [
      job({ chat: { chatId: 'c1', turn: 1, reply: true } }),
      job({}),
      job({ chat: { chatId: 'c1', turn: 1 } }, '  '),
    ])
      assert.equal(await JobContext.before(given, url, stop), given);
    assert.equal(asked.length, 0);
  });
});
