import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HubCommandRelay } from './hub-command-relay';
import { PromptPack } from './prompt-pack';
import { Redactor, RunLog } from './redactor';

// 명령 책 정리 (T8b): 꺼낸 것마다 claude 한 번의 글을 그대로 답하고, 못 풀면 error로 답한다
const skills = join(__dirname, '../../../skills');

function fakeClaude(script: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'fake-claude-'));
  const bin = join(dir, 'claude');
  writeFileSync(bin, `#!/bin/sh\ncat > "${dir}/ask"\n${script}\n`);
  chmodSync(bin, 0o755);
  return bin;
}

function relayWith(items: { id: string; ask: string }[], bin: string) {
  const answers: { id: string; body: object }[] = [];
  const stopper = new AbortController();
  const server = {
    aiLogin: async () => ({ token: 't', version: null, method: 'subscription' }),
    hubCommands: {
      take: async () => {
        const next = items.shift() ?? null;
        if (!next) stopper.abort();
        return next;
      },
      answer: async (id: string, body: object) => {
        answers.push({ id, body });
      },
    },
  };
  const relay = new HubCommandRelay(
    server as never,
    PromptPack.read(skills),
    new RunLog(new Redactor([])),
    bin,
  );
  return { run: () => relay.run(stopper.signal), answers };
}

test('지시문 틀 hub-command-tidy가 있다', () => {
  assert.match(PromptPack.read(skills).fill('hub-command-tidy'), /되풀이되는 짧은 동작/);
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
