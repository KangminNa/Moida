import assert from 'node:assert/strict';
import { test } from 'node:test';
import { type TeachChange, TeachWrong } from '../teach/teach-fix';
import type { TaughtItem } from '../teach/teach-view';
import { LocalRefusal } from './local-scripts';
import { PcLearnTool } from './pc-learn-tool';

// pc_learn (docs/허브.md 8r-2장): 보여 주기를 말로 시작하고 배운 차례를 말로 고친다

const ITEM: TaughtItem = {
  ...{ id: 'a1', site: 'gw.example', name: '반차 임시 보관', url: 'https://gw.example/a', ok: 0 },
  proof: '임시 보관했습니다',
  lines: [
    { n: 1, on: '구분', what: '연차 고르기', pick: 'same', flip: 'each', unread: false },
    { n: 2, on: '임시 보관', what: '누르기', pick: null, flip: null, unread: false },
  ],
  ...{ learned: null, fixes: [], eyed: [] },
};

function made(denied: string | null = null) {
  const log: unknown[] = [];
  let busy = false;
  const scripts = { permitsNow: { deny: () => denied }, chatOf: (id: string) => `chat-${id}` };
  const teach = {
    items: [ITEM],
    start: (name: string, chatId?: string | null) => {
      if (busy) return false;
      busy = true;
      log.push([name, chatId]);
      return true;
    },
    fix: (id: string, changes: readonly TeachChange[], { rename = '' } = {}) => {
      if (changes.some((c) => c.n > 2)) throw new TeachWrong('9번 동작이 없어요');
      log.push([id, changes, rename]);
      return ITEM;
    },
  };
  return { log, tool: new PcLearnTool(scripts as never, teach) };
}

const refused = (code: string) => (e: unknown) => e instanceof LocalRefusal && e.code === code;

test('start는 기다리지 않고 바로 돌아온다. 권한이 없거나 보는 중이면 거절한다', () => {
  const { tool, log } = made();
  const out = tool.call('t1', { step: 'start', name: ' 반차 ' }) as { state: string; note: string };
  assert.equal(out.state, 'watching');
  assert.match(out.note, /기다리지 말고/);
  assert.deepEqual(log, [['반차', 'chat-t1']]);
  assert.throws(() => tool.call('t1', { step: 'start', name: '휴가' }), refused('busy'));
  assert.throws(() => tool.call('t1', { step: 'start' }), refused('bad_input'));
  assert.throws(
    () => made('paused').tool.call('t1', { step: 'start', name: '휴가' }),
    refused('paused'),
  );
});

test('look은 번호와 지금 모습을, fix는 그 번호를 고친다', () => {
  const { tool, log } = made();
  assert.deepEqual(tool.call('t1', { step: 'look', name: '반차 임시 보관' }), {
    ...{ name: ITEM.name, site: ITEM.site, url: ITEM.url, ends_with: ITEM.proof },
    steps: [
      { n: 1, on: '구분', do: '연차 고르기', pick: 'same' },
      { n: 2, on: '임시 보관', do: '누르기' },
    ],
  });
  const at = { step: 'fix', name: ITEM.name };
  tool.call('t1', { ...at, changes: [{ n: 1, to: 'each' }], rename: '반차' });
  assert.deepEqual(log, [['a1', [{ n: 1, to: 'each' }], '반차']]);
  assert.throws(
    () => tool.call('t1', { ...at, changes: [{ n: 9, to: 'drop' }] }),
    refused('bad_change'),
  );
  assert.throws(
    () => tool.call('t1', { ...at, changes: [{ n: 1, to: '?' }] }),
    refused('bad_input'),
  );
  assert.throws(() => tool.call('t1', { step: 'look', name: '없는 일' }), /"반차 임시 보관"/);
});

test('도구 설명에 보여 준 일의 이름과 처음 화면이 붙는다', () => {
  const { tool } = made();
  const { description } = tool.told({ description: '설명.' });
  assert.equal(description, '설명. 지금까지 보여 준 일: "반차 임시 보관" (https://gw.example/a).');
});
