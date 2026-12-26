import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ConfirmAnswer, ConfirmQuestion } from '../hands';
import type { Fencing } from '../shell/fence';
import { CheckFence } from './check-fence';

const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'hub-checkfence-')));

function setup(on: boolean, answer: ConfirmAnswer) {
  const asked: ConfirmQuestion[] = [];
  const fence: Fencing = {
    state: async () => ({ on, why: on ? null : '까닭' }),
    wrap: async (argv, _cwd, env) => ({ argv: ['wrapped', ...argv], env, done: () => [] }),
  };
  const check = new CheckFence(fence, () => ({
    ask: async (q) => {
      asked.push(q);
      return answer;
    },
  }));
  const pass = (argv: string[], prepare = false) =>
    check.pass({ argv, cwd, source: '/repo', prepare });
  return { asked, pass };
}

test('후보의 테스트는 묻지 않고 격리 안에서, 설치는 한 번 묻고 밖에서', async () => {
  const { asked, pass } = setup(true, true);
  const wrap = await pass(['npm', 'test']);
  assert.ok(typeof wrap === 'function');
  assert.deepEqual((await wrap(['a'], {})).argv, ['wrapped', 'a']);
  assert.equal(asked.length, 0);
  assert.equal(await pass(['npm', 'ci'], true), null);
  assert.equal(await pass(['npm', 'ci'], true), null);
  assert.equal(asked.length, 1);
  assert.match(asked[0]?.detail?.fields.at(-1)?.value ?? '', /인터넷/);
});

test('격리가 꺼져 있으면 묻고, 거절하면 돌리지 않는다', async () => {
  const no = setup(false, false);
  assert.match(String(await no.pass(['npm', 'test'])), /거절/);
  assert.match(no.asked[0]?.detail?.fields.at(-1)?.value ?? '', /까닭/);
  assert.match(String(await setup(false, 'timeout').pass(['npm', 'test'])), /시간 안에/);
  assert.equal(await setup(false, true).pass(['npm', 'test']), null);
});
