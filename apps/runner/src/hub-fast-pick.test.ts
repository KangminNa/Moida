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
const BOOK = [{ name: 'folder_list', summary: '폴더 보기', params: [{ name: 'path' }] }];

const job = (chat: object, instruction = '다운로드 폴더 보여줘'): Job =>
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

function calls(status: string, ran: string[]): HubPickCalls {
  return {
    book: async () => BOOK,
    run: async (input: { name: string; args: object }) => {
      ran.push(`${input.name} ${JSON.stringify(input.args)}`);
      return { id: 's1', status, summary: status === 'done' ? '파일 12개' : '경로가 없어요' };
    },
  } as unknown as HubPickCalls;
}

const server = { aiLogin: async () => ({ token: 't', version: null, method: 'subscription' }) };
const pick = (answer: string) =>
  new HubFastPick(server as never, PromptPack.read(skills), fakeClaude(answer));

test('대상 컴퓨터가 있는 새 회차만 해 본다', () => {
  assert.equal(HubFastPick.applies(job({ chatId: 'c', turn: 1, targetHubId: HUB })), true);
  assert.equal(HubFastPick.applies(job({ chatId: 'c', turn: 1 })), false);
  assert.equal(
    HubFastPick.applies(job({ chatId: 'c', turn: 1, targetHubId: HUB, reply: true })),
    false,
  );
});

test('짧은 동작이면 명령 하나로 끝내고 그 요약이 답이다', async () => {
  const ran: string[] = [];
  const out = await pick('{"pick":"folder_list","args":{"path":"~/Downloads"}}').attempt(
    job({ chatId: 'c', turn: 1, targetHubId: HUB }),
    calls('done', ran),
    new AbortController().signal,
  );
  assert.deepEqual(ran, ['folder_list {"path":"~/Downloads"}']);
  assert.deepEqual(out, { answer: '파일 12개', brief: null });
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
