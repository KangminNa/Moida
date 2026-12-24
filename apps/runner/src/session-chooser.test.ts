import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { Job } from './job';
import { Json } from './json';
import type { McpClient } from './mcp-client';
import { PromptPack } from './prompt-pack';
import { type ChooseFor, SessionChooser } from './session-chooser';

// 지난 세션 고르기 (C5a): 세션 카드 → 고른 세션의 회차 카드 → 고른 회차. 카드에 없는 번호는 버리고,
// 모델은 3번까지만 부르고, 꺼 뒀거나 답을 읽지 못하면 null(점수로 고르기)이다
const A = '0190a000-0000-7000-8000-00000000000a';
const B = '0190a000-0000-7000-8000-00000000000b';
const stop = new AbortController().signal;
const job = Job.from(
  Json.of({
    task: { id: 'task-1', kind: 'general', title: '대화', payload: { chat: { chatId: 'c' } } },
    instruction: '소식지 지금도 해?',
    agent: { name: 'Moda', role: '', tool: 'claude' },
    run_token: 'run-token',
  }),
);

/** 부를 때마다 answers의 다음 줄을 답하고, 받은 인자 · 물음을 남기는 claude */
function fakeClaude(answers: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'fake-choose-'));
  answers.forEach((a, i) => {
    writeFileSync(join(dir, `a${i + 1}`), a);
  });
  const bin = join(dir, 'claude');
  writeFileSync(
    bin,
    `#!/bin/sh\ncd '${dir}'\nn=$(($(cat n 2>/dev/null || echo 0) + 1))\necho $n > n\necho "$@" > "args$n"\ncat > "ask$n"\ncat "a$n"\n`,
  );
  chmodSync(bin, 0o755);
  return { bin, saw: (name: string) => readFileSync(join(dir, name), 'utf8') };
}

const SESSIONS = {
  now: '2026-12-22 (화) 08:50',
  text: 's1 | 소식지 만들자\ns2 | 달력',
  refs: [
    { ref: 's1', sessionId: A, n: null },
    { ref: 's2', sessionId: B, n: null },
  ],
  left: 0,
  skip: null,
};
const TURNS = {
  ...SESSIONS,
  text: '## s1\ns1.3 | 그만두자',
  refs: [
    { ref: 's1.1', sessionId: A, n: 1 },
    { ref: 's1.3', sessionId: A, n: 3 },
  ],
};

async function run(answers: string[], first: object = SESSIONS, before?: ChooseFor['before']) {
  const claude = fakeClaude(answers);
  const asked: Json[] = [];
  const doing: string[] = [];
  const server = {
    aiLogin: async () => ({ token: 't', version: null, method: 'subscription' }),
    live: async (_id: string, s: { doing: string }) => {
      doing.push(s.doing);
      return true;
    },
  };
  const mcp = {
    call: async (name: string, args: object) => {
      assert.equal(name, 'session_cards');
      asked.push(Json.of(args));
      return Json.of('sessions' in args ? TURNS : first);
    },
  } as unknown as McpClient;
  const prompts = PromptPack.read(join(__dirname, '../../../skills'));
  const chosen = await new SessionChooser(server as never, prompts, claude.bin).choose(
    { request: job.instruction, taskId: job.taskId, before },
    mcp,
    stop,
  );
  return { chosen, asked, doing, saw: claude.saw };
}

const pick = (...refs: string[]) =>
  JSON.stringify({ picks: refs.map((ref) => ({ ref, role: 'now', why: '까닭' })) });

describe('SessionChooser', () => {
  test('세션을 고르고 그 회차만 한 단계 내려가 고른다', async () => {
    const got = await run([`답: ${pick('s1', 's9')}`, pick('s1.3', 's1.3', 's2.1')]);
    assert.deepEqual(got.chosen, {
      turns: [{ session_id: A, n: 3, role: 'now', why: '까닭' }],
      reading: '',
    });
    assert.doesNotMatch(got.saw('ask1') + got.saw('args1'), /앞 대화|want/);
    assert.deepEqual(got.asked[1]?.texts('sessions'), [A]);
    assert.deepEqual(got.doing, [SessionChooser.DOING, '']);
    assert.match(got.saw('ask1'), /지금: 2026-12-22 .*\n새 말: 소식지 지금도 해\?\n\ns1 \| 소식지/);
    assert.match(got.saw('ask2'), /s1\.3 \| 그만두자/);
    assert.match(got.saw('args1'), /--model haiku .*--effort low/s);
  });

  test('볼 세션이 없다는 답은 빈 목록이다', async () => {
    const got = await run([pick()]);
    assert.deepEqual([got.chosen, got.asked.length], [{ turns: [], reading: '' }, 1]);
  });

  test('옛 세션을 다 싣지 못했으면 모델이 준 낱말로 목록을 한 번만 더 받는다', async () => {
    const more = '{"picks":[],"terms":["뉴스레터","newsletter","x"]}';
    const got = await run([more, pick('s1'), pick('s1.1')], { ...SESSIONS, left: 40 });
    assert.equal(got.chosen?.turns[0]?.n, 1);
    assert.deepEqual(got.asked[1]?.texts('terms'), ['뉴스레터', 'newsletter']);
    assert.deepEqual((await run([more])).asked.length, 1, '다 실었으면 다시 받지 않는다');
    const twice = await run([more, more], { ...SESSIONS, left: 40 });
    assert.deepEqual([twice.chosen?.turns, twice.asked.length], [[], 2]);
  });

  test('꺼 뒀거나 승인이거나 답을 읽지 못하면 null: 점수로 고른다', async () => {
    for (const skip of ['off', 'approval']) {
      const got = await run([], { ...SESSIONS, skip });
      assert.deepEqual([got.chosen, got.doing], [null, []]);
    }
    assert.deepEqual((await run([], { ...SESSIONS, skip: 'empty' })).chosen?.turns, []);
    assert.equal((await run(['모르겠어요'])).chosen, null);
    assert.equal((await run([pick('s1'), '{"picks": 3}'])).chosen, null);
  });

  test('앞 대화가 있으면 함께 보여 주고, 푼 뜻으로 회차를 고른다 (Q1)', async () => {
    const before = [
      ['owner', '소식지는?'],
      ['agent', '지웠어요'],
    ] as const;
    const first = `{"want":"소식지를 왜 지웠는지","picks":[{"ref":"s1","role":"decided"}]}`;
    const got = await run([first, pick('s1.3')], SESSIONS, before);
    assert.deepEqual([got.chosen?.turns.length, got.chosen?.reading], [1, '소식지를 왜 지웠는지']);
    assert.match(got.saw('ask1'), /\n앞 대화:\n사람: 소식지는\?\nModa: 지웠어요\n\n새 말: /);
    assert.match(got.saw('args1'), /"want":"새 말의 뜻 한 문장"/);
    assert.match(got.saw('ask2'), /새 말의 뜻\(앞 대화로 푼 것\): 소식지를 왜 지웠는지\n/);
    assert.equal(got.asked[0]?.text('before'), '소식지는?\n지웠어요');
    assert.match(got.asked[1]?.text('request') ?? '', /\n소식지를 왜 지웠는지$/);
  });

  test('모르는 역할은 참고로 읽는다', () => {
    const got = SessionChooser.read('{"picks":[{"ref":"s1","role":"best"},{"no":1},null]}');
    assert.deepEqual(got, { picks: [{ ref: 's1', role: 'ref', why: '' }], terms: [], want: '' });
  });
});
