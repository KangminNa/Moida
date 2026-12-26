import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { FastChoice } from './fast-choice';
import { HubFastPick } from './hub-fast-pick';
import type { HubPickCalls } from './hub-pick-calls';
import { Job } from './job';
import { Json } from './json';
import { PromptPack } from './prompt-pack';

// 빠른 길 (T8d · 네 갈래 2026-12-26): 바로 답 · 명령 3개까지 · 화면 일 하나 · Moda에게.
// 보내기 · 지우기는 모델도 부르지 않고 Moda에게 가고, 실패하면 그 사정을 단락으로 넘긴다
const skills = join(__dirname, '../../../skills');
const HUB = 'aaaaaaaa-0000-4000-8000-000000000001';
const line = (name: string, summary: string, param: string, hand = 'files') => ({
  name,
  summary,
  params: [{ name: param }],
  hands: [hand],
});
const BOOK = [
  line('folder_list', '폴더 보기', 'path'),
  line('file_read', '글 파일 읽기', 'path'),
  line('app_open', '앱 열기', 'app', 'desktop'),
  line('app_press', '이름으로 누르기', 'target', 'desktop'),
  line('app_do', '화면을 보며 하기', 'task', 'desktop'),
  line('git_status', '저장소 상태', 'repo', 'shell'),
  line('shell_run', '명령 하나 돌리기', 'argv', 'shell'),
];
const CHAT = { chatId: 'c', turn: 1, targetHubId: HUB };

const job = (chat: object = CHAT, instruction = '다운로드 폴더에 든 것 좀 볼까'): Job =>
  Job.from(
    Json.of({
      task: { id: 'task-1', kind: 'general', title: '대화', payload: { chat } },
      instruction,
      agent: { name: 'Moda', role: '', tool: 'claude' },
      run_token: 'run-token',
    }),
  );

/** 부를 때마다 다음 답을 내는 claude. 받은 물음은 ask<n>에 남는다 */
function fakeClaude(answers: readonly string[]): { bin: string; asked: () => string[] } {
  const dir = mkdtempSync(join(tmpdir(), 'fake-claude-'));
  const bin = join(dir, 'claude');
  answers.forEach((a, i) => {
    writeFileSync(join(dir, `answer${i + 1}`), a);
  });
  writeFileSync(
    bin,
    `#!/bin/sh\nn=1; while [ -f '${dir}'/ask$n ]; do n=$((n+1)); done\ncat > '${dir}'/ask$n\ncat '${dir}'/answer$n\n`,
  );
  chmodSync(bin, 0o755);
  const asked = () =>
    readdirSync(dir)
      .filter((f) => f.startsWith('ask'))
      .sort()
      .map((f) => readFileSync(join(dir, f), 'utf8'));
  return { bin, asked };
}

const LISTED = {
  result: { outputs: [{ path: '/home/me/Downloads', entries: [{ path: 'a.pdf', type: 'file' }] }] },
};

/** 스크립트의 요약은 무엇을 했든 "마쳤어요"다 (앱의 ScriptRun) */
function calls(status: string, ran: string[], more: object = LISTED, os = 'macos'): HubPickCalls {
  const script = () => {
    const summary = status === 'done' ? '마쳤어요' : '경로가 없어요';
    return Json.of({ id: 's1', status, summary, ...more });
  };
  return {
    book: async () => ({ os, lines: BOOK }),
    run: async (input: { name: string; args: object; requestId: string }) => {
      ran.push(`${input.requestId} ${input.name} ${JSON.stringify(input.args)}`);
      return script();
    },
    screen: async (input: { goal: string; app: string | null }) => {
      ran.push(`screen ${input.app} ${input.goal}`);
      return script();
    },
    tell: async (text: string) => {
      ran.push(`tell ${text}`);
    },
  } as unknown as HubPickCalls;
}

const server = { aiLogin: async () => ({ token: 't', version: null, method: 'subscription' }) };
const lines: string[] = [];
function pick(...answers: string[]) {
  const claude = fakeClaude(answers);
  const fast = new HubFastPick(
    server as never,
    PromptPack.read(skills),
    { info: (l) => lines.push(l) },
    claude.bin,
  );
  const go = (given: Job, by: HubPickCalls) =>
    fast.attempt(given, by, new AbortController().signal);
  return { go, asked: claude.asked };
}
const run = (steps: object[], read = false) => JSON.stringify({ do: 'run', steps, read });
const LIST = { name: 'folder_list', args: { path: '~/Downloads' } };

test('대상 컴퓨터가 있는 새 회차만 해 본다', () => {
  assert.equal(HubFastPick.applies(job()), true);
  assert.equal(HubFastPick.applies(job({ chatId: 'c', turn: 1 })), false);
  assert.equal(HubFastPick.applies(job({ ...CHAT, reply: true })), false);
});

test('바로 답할 말은 컴퓨터를 건드리지 않고 답한다. 앞 대화를 함께 본다', async () => {
  const ran: string[] = [];
  const p = pick('{"do":"answer","text":"아까 옮긴 파일은 12개예요"}');
  const history = [
    { from: 'owner', text: 'PDF 정리해줘' },
    { from: 'agent', text: 'PDF 12개를 옮겼어요' },
  ];
  const out = await p.go(job({ ...CHAT, history }, '몇 개 옮겼다고?'), calls('done', ran));
  assert.deepEqual(out, { answer: '아까 옮긴 파일은 12개예요', brief: null });
  assert.deepEqual(ran, []);
  const asked = JSON.parse(p.asked()[0] ?? '{}');
  assert.deepEqual(asked.before.at(-1), ['agent', 'PDF 12개를 옮겼어요']);
  assert.deepEqual(
    asked.book.map((c: { name: string }) => c.name),
    ['folder_list', 'file_read', 'app_open', 'app_press', 'git_status'],
    '아무 명령이나 돌리는 셸 · 화면 일 명령은 보이지 않는다',
  );
});

test('보여 주기만 하면 되는 명령은 결과로 만든 한 줄이 답이다 (모델 한 번)', async () => {
  const ran: string[] = [];
  const p = pick(run([LIST]));
  const out = await p.go(job(), calls('done', ran));
  assert.deepEqual(ran, ['task-1:fast folder_list {"path":"~/Downloads"}']);
  assert.deepEqual(out, { answer: 'Downloads: 1개 있어요\n\n- a.pdf', brief: null });
  assert.equal(p.asked().length, 1);
  assert.match(
    lines.at(-1) ?? '',
    /빠른 길 run folder_list \(빠른 모델\) · 고르기 \d+ms · 실행 \d+ms · 답 \d+ms · 끝/,
  );
});

test('읽어야 답할 수 있으면 빠른 모델이 결과를 읽고 짧게 답한다', async () => {
  const p = pick(run([LIST], true), '{"say":"a.pdf가 제일 커요"}');
  const out = await p.go(job(CHAT, '제일 큰 파일 뭐야?'), calls('done', []));
  assert.equal(out.answer, 'a.pdf가 제일 커요');
  assert.match(p.asked()[1] ?? '', /"did":\[\{"name":"folder_list"[\s\S]*a\.pdf/);

  const blank = await pick(run([LIST], true), '{"say":""}').go(job(), calls('done', []));
  assert.equal(blank.answer, null);
  assert.match(blank.brief ?? '', /상태 done/);

  const long = { result: { outputs: [{ path: '/a', text: '글'.repeat(9_000) }] } };
  const q = pick(run([LIST], true));
  assert.equal((await q.go(job(), calls('done', [], long))).answer, null);
  assert.equal(q.asked().length, 1, '다 싣지 못하면 잘린 것으로 답하지 않는다');
});

test('명령은 셋까지 차례로, 막히면 거기서 멈추고 한 것과 막힌 것을 넘긴다', async () => {
  const ran: string[] = [];
  const two = [LIST, { name: 'app_open', args: { app: 'Notes' } }];
  const out = await pick(run(two), '{"say":"폴더를 보고 메모를 열었어요"}').go(
    job(),
    calls('done', ran),
  );
  assert.deepEqual(ran, [
    'task-1:fast folder_list {"path":"~/Downloads"}',
    'task-1:fast2 app_open {"app":"Notes"}',
  ]);
  assert.equal(out.answer, '폴더를 보고 메모를 열었어요');

  const stuck: string[] = [];
  const failed = await pick(run(two)).go(job(), calls('failed', stuck));
  assert.equal(stuck.length, 1);
  assert.equal(failed.answer, null);
  assert.match(failed.brief ?? '', /folder_list[\s\S]*상태 failed · 경로가 없어요/);
  assert.match(failed.brief ?? '', /같은 것을 되풀이하지 말고/);
});

test('화면 일은 바로 시작하고, 덜 끝나면 남은 것을 Moda가 잇는다', async () => {
  const way = '{"do":"screen","app":"Spotify","goal":"재생 단추를 누른다"}';
  const ran: string[] = [];
  const done = { result: { outputs: [{ app: 'Spotify', done: true }] } };
  const out = await pick(way, '{"say":"음악을 틀었어요"}').go(
    job(CHAT, '음악 틀어줘'),
    calls('done', ran, done),
  );
  assert.deepEqual(ran, ['screen Spotify 재생 단추를 누른다']);
  assert.equal(out.answer, '음악을 틀었어요');

  const half = { result: { outputs: [{ done: false, stuck: '단추가 없어요' }] } };
  const left = await pick(way).go(job(CHAT, '음악 틀어줘'), calls('done', [], half));
  assert.equal(left.answer, null);
  assert.match(left.brief ?? '', /상태 unfinished/);
});

test('큰 일은 한 줄 먼저 알리고 Moda에게 그대로 둔다', async () => {
  const ran: string[] = [];
  const out = await pick('{"do":"big"}').go(
    job(CHAT, '이 폴더 견적서로 비교표 만들어줘'),
    calls('done', ran),
  );
  assert.deepEqual(out, { answer: null, brief: null });
  assert.deepEqual(ran, ['tell 자료부터 모을게요']);
});

test('보내기 · 지우기는 모델도 부르지 않고 Moda에게. 짧은 대답은 앞의 말까지 본다', async () => {
  const history = [{ from: 'agent', text: '민지에게 이 글을 보낼까요?' }];
  for (const given of [
    job(CHAT, '다운로드 폴더의 옛 파일 지워줘'),
    job(CHAT, '이 파일 메일로 보내줘'),
    job({ ...CHAT, history }, '응 그렇게 해'),
  ]) {
    const p = pick(run([LIST]));
    assert.deepEqual(await p.go(given, calls('done', [])), { answer: null, brief: null });
    assert.deepEqual(p.asked(), []);
  }
  const press = run([{ name: 'app_press', args: { app: 'Mail', target: '보내기' } }]);
  assert.deepEqual(FastChoice.read(press, BOOK), { do: 'big' });
  assert.deepEqual(FastChoice.read('{"do":"screen","goal":"글을 전송한다"}', BOOK), { do: 'big' });
});

test('정해 둔 말은 모델도 로그인도 없이 그 OS의 앱 이름으로 연다', async () => {
  const noModel = new HubFastPick(
    { aiLogin: () => assert.fail('로그인을 받지 않는다') } as never,
    PromptPack.read(skills),
    { info: (l) => lines.push(l) },
    '/없는/claude',
  );
  const opened = { result: { outputs: [{ app: 'google chrome', title: '새 탭' }] } };
  for (const [os, app] of [
    ['macos', 'Google Chrome'],
    ['windows', 'chrome'],
  ] as const) {
    const ran: string[] = [];
    const out = await noModel.attempt(
      job(CHAT, '크롬 열어줘'),
      calls('done', ran, opened, os),
      new AbortController().signal,
    );
    assert.deepEqual(ran, [`task-1:fast app_open {"app":"${app}"}`]);
    assert.deepEqual(out, { answer: '크롬을 열었어요', brief: null });
  }
  assert.match(lines.at(-1) ?? '', /정해 둔 말/);
});

test('미리 보기가 켜진 컴퓨터는 했다고 말하지 않는다', async () => {
  const more = { result: { previewed: [{ verb: 'open' }], outputs: [] } };
  const out = await pick(run([LIST], true)).go(job(), calls('done', [], more));
  assert.match(out.answer ?? '', /실제로 하지 않았어요/);
});

test('모양이 틀린 답 · 책에 없는 이름 · 넷 이상은 Moda에게', () => {
  for (const bad of [
    '모르겠어요',
    '{"do":"run","steps":[]}',
    run([{ name: 'rm_all', args: {} }]),
    run([LIST, LIST, LIST, LIST]),
    '{"do":"answer","text":""}',
    '{"do":"screen"}',
  ])
    assert.deepEqual(FastChoice.read(bad, BOOK), { do: 'big' }, bad);
  assert.deepEqual(FastChoice.read('답: {"do":"run","steps":[{"name":"folder_list"}]}', BOOK), {
    do: 'run',
    steps: [{ name: 'folder_list', args: {} }],
    read: false,
  });
});
