import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HubFastPick, type HubPickCalls } from './hub-fast-pick';
import { Job } from './job';
import { Json } from './json';
import { PromptPack } from './prompt-pack';

// 빠른 고르기 (T8d): 대상 컴퓨터가 있는 새 회차에서 짧은 동작 하나면 명령 하나로 끝내고,
// 결과물을 만드는 일은 고르지 않아 Moda에게 둔다. 실패하면 그 사정을 단락으로 Moda에게 넘긴다
const skills = join(__dirname, '../../../skills');
const HUB = 'aaaaaaaa-0000-4000-8000-000000000001';
const BOOK = [
  { name: 'folder_list', summary: '폴더 보기', params: [{ name: 'path' }] },
  { name: 'file_read', summary: '글 파일 읽기', params: [{ name: 'path' }] },
  { name: 'app_open', summary: '앱 열기', params: [{ name: 'app' }] },
];

const job = (chat: object, instruction = '다운로드 폴더에 든 것 좀 볼까'): Job =>
  Job.from(
    Json.of({
      task: { id: 'task-1', kind: 'general', title: '대화', payload: { chat } },
      instruction,
      agent: { name: 'Moda', role: '', tool: 'claude' },
      run_token: 'run-token',
    }),
  );

function fakeClaude(answer: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'fake-claude-'));
  const bin = join(dir, 'claude');
  writeFileSync(bin, `#!/bin/sh\ncat > /dev/null\necho '${answer}'\n`);
  chmodSync(bin, 0o755);
  return bin;
}

const LISTED = {
  result: { outputs: [{ path: '/home/me/Downloads', entries: [{ path: 'a.pdf', type: 'file' }] }] },
};

/** 스크립트의 요약은 무엇을 했든 "마쳤어요"다 (앱의 ScriptRun) */
function calls(status: string, ran: string[], more: object = LISTED, os = 'macos'): HubPickCalls {
  return {
    book: async () => ({ os, lines: BOOK }),
    run: async (input: { name: string; args: object }) => {
      ran.push(`${input.name} ${JSON.stringify(input.args)}`);
      const summary = status === 'done' ? '마쳤어요' : '경로가 없어요';
      return Json.of({ id: 's1', status, summary, ...more });
    },
  } as unknown as HubPickCalls;
}

const server = { aiLogin: async () => ({ token: 't', version: null, method: 'subscription' }) };
const lines: string[] = [];
const pick = (answer: string) =>
  new HubFastPick(
    server as never,
    PromptPack.read(skills),
    { info: (line) => lines.push(line) },
    fakeClaude(answer),
  );

test('대상 컴퓨터가 있는 새 회차만 해 본다', () => {
  assert.equal(HubFastPick.applies(job({ chatId: 'c', turn: 1, targetHubId: HUB })), true);
  assert.equal(HubFastPick.applies(job({ chatId: 'c', turn: 1 })), false);
  assert.equal(
    HubFastPick.applies(job({ chatId: 'c', turn: 1, targetHubId: HUB, reply: true })),
    false,
  );
});

test('짧은 동작이면 명령 하나로 끝내고 결과로 만든 한 줄이 답이다', async () => {
  const ran: string[] = [];
  const out = await pick('{"pick":"folder_list","args":{"path":"~/Downloads"}}').attempt(
    job({ chatId: 'c', turn: 1, targetHubId: HUB }),
    calls('done', ran),
    new AbortController().signal,
  );
  assert.deepEqual(ran, ['folder_list {"path":"~/Downloads"}']);
  assert.deepEqual(out, { answer: 'Downloads: 1개 있어요\n\n- a.pdf', brief: null });
  assert.match(
    lines.at(-1) ?? '',
    /바로 실행 folder_list \(빠른 모델\) · 고르기 \d+ms · 실행 \d+ms · 끝/,
  );
});

test('정해 둔 말은 모델도 로그인도 없이 그 OS의 앱 이름으로 연다', async () => {
  const noModel = new HubFastPick(
    { aiLogin: () => assert.fail('로그인을 받지 않는다') } as never,
    PromptPack.read(skills),
    { info: (line) => lines.push(line) },
    '/없는/claude',
  );
  const opened = { result: { outputs: [{ app: 'google chrome', title: '새 탭' }] } };
  for (const [os, app] of [
    ['macos', 'Google Chrome'],
    ['windows', 'chrome'],
  ] as const) {
    const ran: string[] = [];
    const out = await noModel.attempt(
      job({ chatId: 'c', turn: 1, targetHubId: HUB }, '크롬 열어줘'),
      calls('done', ran, opened, os),
      new AbortController().signal,
    );
    assert.deepEqual(ran, [`app_open {"app":"${app}"}`]);
    assert.deepEqual(out, { answer: '크롬을 열었어요', brief: null });
  }
  assert.match(lines.at(-1) ?? '', /정해 둔 말/);
});

test('끝까지 못 한 화면 일 · 읽어서 답할 결과는 답하지 않고 Moda에게 넘긴다', async () => {
  const hand = async (name: string, more: object) =>
    pick(`{"pick":"${name}","args":{}}`).attempt(
      job({ chatId: 'c', turn: 1, targetHubId: HUB }),
      calls('done', [], more),
      new AbortController().signal,
    );
  const half = await hand('folder_list', { ...LISTED, did: { done: false, why: 'not_found' } });
  assert.equal(half.answer, null);
  assert.match(half.brief ?? '', /상태 unfinished/);
  const read = await hand('file_read', { result: { outputs: [{ path: '/a.txt', text: '글' }] } });
  assert.equal(read.answer, null);
  assert.match(read.brief ?? '', /상태 done[\s\S]*다시 하지 말고 hub_status로/);
});

test('고르지 않으면 Moda 그대로, 실패하면 사정을 단락으로 넘긴다', async () => {
  const none: string[] = [];
  const skipped = await pick('{"pick":null}').attempt(
    job({ chatId: 'c', turn: 1, targetHubId: HUB }, '다운로드 폴더를 정리해서 보고서로 만들어줘'),
    calls('done', none),
    new AbortController().signal,
  );
  assert.deepEqual(skipped, { answer: null, brief: null });
  assert.deepEqual(none, []);

  const failed = await pick('{"pick":"folder_list","args":{"path":"~/없음"}}').attempt(
    job({ chatId: 'c', turn: 1, targetHubId: HUB }),
    calls('failed', []),
    new AbortController().signal,
  );
  assert.equal(failed.answer, null);
  assert.match(failed.brief ?? '', /folder_list/);
  assert.match(failed.brief ?? '', /같은 명령을 되풀이하지 말고/);
});

test('책에 없는 이름 · 모양이 틀린 답은 고르지 않은 것', () => {
  assert.equal(HubFastPick.read('{"pick":"rm_all","args":{}}', BOOK), null);
  assert.equal(HubFastPick.read('모르겠어요', BOOK), null);
  assert.deepEqual(HubFastPick.read('답: {"pick":"folder_list"}', BOOK), {
    name: 'folder_list',
    args: {},
  });
});
