import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HubRow } from '../hub.tables';
import { ScriptGate } from './script-gate.policy';

// 맡길 허브 (T3): 대화가 고른 컴퓨터가 기본, 다른 컴퓨터는 other_hub, 서버 대화는 hub_id가 있어야 한다 (no_hub)

const MAC = 'aaaaaaaa-0000-4000-8000-000000000001';
const PC = 'aaaaaaaa-0000-4000-8000-000000000002';
const reasonOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return (error as { why?: string }).why ?? (error as Error).message;
  }
  return null;
};

test('대화가 고른 컴퓨터를 기본으로, 같은 id면 그대로', () => {
  assert.equal(ScriptGate.pick(null, { chatId: 'c', hubId: MAC }), MAC);
  assert.equal(ScriptGate.pick(MAC, { chatId: 'c', hubId: MAC }), MAC);
});

test('다른 컴퓨터는 other_hub. 허락받은 남의 컴퓨터는 된다 (O5b)', () => {
  const rows = (shares: [] | null) => ({ hub: { id: PC } as HubRow, grants: [], shares });
  const chat = { chatId: 'c', hubId: MAC };
  assert.equal(
    reasonOf(() => ScriptGate.assertAimed(rows(null), chat)),
    'other_hub',
  );
  assert.equal(
    reasonOf(() => ScriptGate.assertAimed(rows([]), chat)),
    null,
  );
  assert.equal(
    reasonOf(() => ScriptGate.assertAimed(rows(null), { chatId: 'c', hubId: null })),
    null,
  );
});

test('이 서버 대화 · 대화가 아닌 일은 적은 hub_id, 비우면 no_hub', () => {
  assert.equal(ScriptGate.pick(PC, { chatId: 'c', hubId: null }), PC);
  assert.equal(ScriptGate.pick(PC, null), PC);
  assert.equal(
    reasonOf(() => ScriptGate.pick(null, null)),
    'no_hub',
  );
});
