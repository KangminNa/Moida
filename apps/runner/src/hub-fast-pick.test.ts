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

// 빠른 길 (T8d · 네 갈래 2026-12-26): 바로 답 · 명령 3개까지 · 화면 일 하나 · 말한 글 보내기 · Moda에게.
// 지우기 · 결제는 모델도 부르지 않고 Moda에게 가고, 말한 글 그대로 보내기는 바로 하며, 실패하면 그 사정을 단락으로 넘긴다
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
const BIG = { do: 'big', past: true };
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
  assert.deepEqual(out, {
    answer: '아까 옮긴 파일은 12개예요',
    brief: null,
    past: true,
    spent: {},
  });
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
  assert.deepEqual([out.answer, out.brief], ['Downloads: 1개 있어요\n\n- a.pdf', null]);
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

test('사이트 일은 그 OS의 브라우저 이름과 주소로 연다. 주소가 아닌 것은 뺀다', async () => {
  for (const [os, url, sent] of [
    ['macos', 'https://www.coupang.com', ['Google Chrome', 'https://www.coupang.com']],
    ['windows', 'javascript:alert(1)', ['chrome', null]],
  ] as const) {
    const by = calls('done', [], { result: { outputs: [{ done: true }] } }, os);
    const got: unknown[] = [];
    const { screen } = by;
    by.screen = (input, stop) => {
      got.push(input.app, input.url);
      return screen(input, stop);
    };
    const way = JSON.stringify({ do: 'screen', app: 'Chrome', url, goal: '주문 내역을 읽는다' });
    await pick(way, '{"say":"세 건이에요"}').go(job(CHAT, '쿠팡 주문 내역 보여줘'), by);
    assert.deepEqual(got, sent);
  }
});

test('큰 일은 한 줄 먼저 알리고 Moda에게. 지난 세션이 필요한지도 넘긴다', async () => {
  for (const [said, past, told] of [
    ['{"do":"big"}', true, 'tell 자료부터 모을게요'],
    ['{"do":"big","past":false}', false, 'tell 바로 시작할게요'],
  ] as const) {
    const ran: string[] = [];
    const given = job(CHAT, '이 폴더 견적서로 비교표 만들어줘');
    const out = await pick(said).go(given, calls('done', ran));
    assert.deepEqual(out, { answer: null, brief: null, past, spent: {} });
    assert.deepEqual(ran, [told]);
  }
});

test('지우기 · 결제 · 올리기는 모델도 부르지 않고 Moda에게. 짧은 대답은 앞의 말까지 본다', async () => {
  const history = [{ from: 'agent', text: '민지에게 이 글을 보낼까요?' }];
  for (const given of [
    job(CHAT, '다운로드 폴더의 옛 파일 지워줘'),
    job(CHAT, '이 사진 인스타에 올려줘'),
    job(CHAT, '장바구니에 있는 거 주문해줘'),
    job({ ...CHAT, history }, '응 그렇게 해'),
  ]) {
    const p = pick(run([LIST]));
    const out = await p.go(given, calls('done', []));
    assert.deepEqual([out.answer, out.brief, out.past], [null, null, true]);
    assert.deepEqual(p.asked(), []);
  }
  const press = run([{ name: 'app_press', args: { app: 'Mail', target: '보내기' } }]);
  assert.deepEqual(FastChoice.read(press, BOOK, '메일 앱 단추 눌러줘'), BIG);
  assert.deepEqual(FastChoice.read('{"do":"screen","goal":"글을 전송한다"}', BOOK, '해줘'), BIG);
});

test('하라는 말과 볼 것의 이름을 가른다', () => {
  for (const light of [
    '주문 내역 보여줘',
    '보낸 메일 몇 개야?',
    '어제 주문한 거 언제 와?',
    '결제 금액 알려줘',
  ])
    assert.equal(FastChoice.weight(light), 'light', light);
  for (const hard of [
    '주문 내역 지워줘',
    '주문 목록대로 주문해줘',
    '주문한 거 취소해줘',
    '로그인해줘',
  ])
    assert.equal(FastChoice.weight(hard), 'hard', hard);
  for (const send of ['민준이한테 안녕 보내줘', '답장해줘', '보낸 메일 다시 보내줘'])
    assert.equal(FastChoice.weight(send), 'send', send);
});

const SEND = '{"do":"send","app":"KakaoTalk","to":"민준","text":"안녕"}';
const seen = (state: string) => ({
  result: {
    outputs: [{ done: true, sent: { to: '민준', state }, ms: { look: 1, think: 2, person: 3 } }],
  },
});

test('말한 글 그대로 보내기는 바로 시작한다. 할 일의 글은 틀로 쓰고, 뜬 것을 봤으면 모델 한 번으로 끝난다', async () => {
  const ran: string[] = [];
  const history = [{ from: 'agent', text: '지수에게 보낼까요?' }];
  const p = pick(SEND);
  const out = await p.go(
    job({ ...CHAT, history }, '민준이한테 안녕 보내줘'),
    calls('done', ran, seen('seen')),
  );
  assert.equal(out.answer, '민준에게 보냈어요: "안녕"');
  assert.equal(p.asked().length, 1);
  assert.match(ran[0] ?? '', /^screen KakaoTalk "민준"에게 글 하나를 한 번만[\s\S]*보낼 글: 안녕$/);
  assert.deepEqual([out.spent.screen, out.spent.person], [3, 3]);

  const unsure = await pick(SEND, '{"say":"보냈지만 확인하지 못했어요"}').go(
    job(CHAT, '민준이한테 안녕 보내줘'),
    calls('done', [], seen('unseen')),
  );
  assert.equal(unsure.answer, '보냈지만 확인하지 못했어요');
});

test('사람이 거절하면 Moda가 다른 길로 다시 하지 않는다', async () => {
  const by = calls('stopped', []);
  by.screen = async () => Json.of({ id: 's', status: 'stopped', summary: '사람이 거절했어요' });
  const out = await pick(SEND).go(job(CHAT, '민준이한테 안녕 보내줘'), by);
  assert.deepEqual([out.answer, out.brief], ['멈췄어요: 사람이 거절했어요', null]);
});

test('사람이 하지 않은 말 · 딸린 일 · 돈은 바로 보내지 않는다', () => {
  const read = (said: string, to = '민준', text = '안녕') =>
    FastChoice.read(JSON.stringify({ do: 'send', to, text }), BOOK, said).do;
  assert.equal(read('민준이한테 안녕  보내줘'), 'send');
  assert.equal(read('민준이한테 "파일 봤어?" 보내줘', '민준', '파일 봤어?'), 'send');
  for (const said of [
    '민준이한테 인사 보내줘',
    '지수한테 안녕 보내줘',
    '안녕 보내줘',
    '민준이한테 안녕 보내고 사진도 보내줘',
    '민준이한테 내일 안녕 보내줘',
    '민준이한테 답장 오면 안녕 보내줘',
    '민준이한테 안녕 보내지 마',
    '민준이 안녕',
  ])
    assert.equal(read(said), 'big', said);
  assert.equal(read('민준이한테 5만원 보내줘', '민준', '5만원'), 'big');
  assert.equal(read('민준이한테 3000 보내줘', '민준', '3000'), 'big');
  // 보내라는 말을 다른 길로 알아들은 답
  assert.deepEqual(
    FastChoice.read('{"do":"answer","text":"보냈어요"}', BOOK, '민준이한테 안녕 보내줘'),
    BIG,
  );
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
    assert.deepEqual([out.answer, out.brief], ['크롬을 열었어요', null]);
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
    assert.deepEqual(FastChoice.read(bad, BOOK, ''), BIG, bad);
  assert.deepEqual(FastChoice.read('답: {"do":"run","steps":[{"name":"folder_list"}]}', BOOK, ''), {
    do: 'run',
    steps: [{ name: 'folder_list', args: {} }],
    read: false,
  });
});
