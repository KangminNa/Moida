import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TidyQueue } from './hub-tidy-calls';
import { HubTidyRelay } from './hub-tidy-relay';
import { PromptPack } from './prompt-pack';
import { Redactor, RunLog } from './redactor';

// 정리 큐 (T8b · V3b): 꺼낸 것마다 claude 한 번의 글을 그대로 답하고, 못 풀면 error로 답한다
const skills = join(__dirname, '../../../skills');

function fakeClaude(script: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'fake-claude-'));
  const bin = join(dir, 'claude');
  writeFileSync(bin, `#!/bin/sh\ncat > "${dir}/ask"\n${script}\n`);
  chmodSync(bin, 0o755);
  return bin;
}

function relayWith(
  items: { id: string; ask: string }[],
  bin: string,
  queue: TidyQueue = 'command',
) {
  const asked = new Set<string>();
  const answers: { id: string; body: object }[] = [];
  const stopper = new AbortController();
  const server = {
    aiLogin: async () => ({ token: 't', version: null, method: 'subscription' }),
    hubTidy: {
      take: async (from: TidyQueue) => {
        asked.add(from);
        const next = items.shift() ?? null;
        if (!next) stopper.abort();
        return next;
      },
      answer: async (_from: TidyQueue, id: string, body: object) => {
        answers.push({ id, body });
      },
    },
  };
  const relay = new HubTidyRelay(
    queue,
    server as never,
    PromptPack.read(skills),
    new RunLog(new Redactor([])),
    bin,
  );
  return { run: () => relay.run(stopper.signal), answers, asked };
}

test('큐마다 지시문 틀이 있다', () => {
  assert.match(PromptPack.read(skills).fill('hub-command-tidy'), /되풀이되는 짧은 동작/);
  assert.match(PromptPack.read(skills).fill('hub-note-tidy'), /사용법/);
  assert.match(PromptPack.read(skills).fill('session-rules'), /앞으로 다른 세션에서도/);
  assert.match(PromptPack.read(skills).fill('session-notes'), /결론/);
  assert.match(PromptPack.read(skills).fill('session-left'), /한 글자도 바꾸지 않고/);
});

test('꺼낸 것마다 모델의 답 글을 그대로, 실패면 error로', async () => {
  const ok = relayWith(
    [{ id: 'a', ask: '{"kind":"new_success"}' }],
    fakeClaude(`echo '{"action":"skip","note":"한 번뿐"}'`),
  );
  await ok.run();
  assert.deepEqual(ok.answers, [{ id: 'a', body: { text: '{"action":"skip","note":"한 번뿐"}' } }]);
  const bad = relayWith([{ id: 'b', ask: '{}' }], fakeClaude('exit 3'));
  await bad.run();
  assert.deepEqual(bad.answers, [{ id: 'b', body: { error: 'claude가 3로 끝났어요' } }]);
});

test('앱별 사용법은 빠른 모델로, 자기 큐에서만 꺼낸다', async () => {
  const bin = fakeClaude('echo "$@"');
  const note = relayWith([{ id: 'n', ask: '{}' }], bin, 'note');
  await note.run();
  assert.deepEqual([...note.asked], ['note']);
  assert.match(JSON.stringify(note.answers), /haiku/);
});
