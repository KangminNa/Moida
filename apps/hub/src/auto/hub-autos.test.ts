import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PushReply } from '@moida/transcript';
import { type AutosView, HubAutos } from './hub-autos';

const row = (schedule_id: string, more: object = {}): Record<string, unknown> => ({
  schedule_id,
  version: 1,
  title: '업무 일지',
  instruction: '업무 일지를 쓴다',
  enabled: true,
  trigger: 'time',
  mode: 'daily',
  at_minute: 570,
  weekdays: [1, 2, 3, 4, 5],
  grace_minutes: 1440,
  next_run_at: '2026-12-31T00:30:00.000Z',
  chat_id: 'c1',
  doing: null,
  runs: [{ slot: '2026-12-30T00:30:00.000Z', outcome: 'nothing', note: '새 공지 없음' }],
  ...more,
});
const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
};

function autosWith(list: () => PushReply, act: () => PushReply = list) {
  const calls: [string, unknown][] = [];
  const views: AutosView[] = [];
  const autos = new HubAutos(
    {
      call: async (tool, args) => {
        calls.push([tool, args]);
        return tool === 'schedules_here' ? list() : act();
      },
    },
    () => true,
    (view) => views.push(view),
    () => new Promise(() => {}),
  );
  return { autos, calls, last: () => views.at(-1) as AutosView };
}
const listed = (...schedules: object[]) => ({ value: { schedules } }) as PushReply;

test('창이 보이면 이 컴퓨터의 자동화를 읽는다. 모르는 모양은 버린다', async () => {
  const { autos, last } = autosWith(() => listed(row('a'), { title: 'id 없음' }));
  autos.watch(true);
  await settle();
  const { can, items } = last();
  assert.deepEqual([can, items.length], [true, 1]);
  const [a] = items;
  assert.deepEqual([a?.atMinute, a?.weekdays, a?.chatId], [570, [1, 2, 3, 4, 5], 'c1']);
  assert.equal(a?.runs[0]?.note, '새 공지 없음');
});

test('도구가 없는 서버 · 팀원의 앱에는 화면이 없다', async () => {
  const none = { refused: { message: '없는 도구', scope: 'tool' } } as unknown as PushReply;
  const { autos, last } = autosWith(() => none);
  autos.watch(true);
  await settle();
  assert.deepEqual([last().can, last().items], [false, []]);
  assert.equal(await autos.waiting(), false);
});

test('누르면 본 버전과 함께 보내고 새 목록을 보인다. 거절이면 까닭과 지금 모습을', async () => {
  let refuse = false;
  const { autos, calls, last } = autosWith(
    () => listed(row('a', { version: refuse ? 3 : 1 })),
    () =>
      refuse
        ? ({ refused: { message: '그사이 바뀌었어요' } } as PushReply)
        : listed(row('a', { version: 2, enabled: false })),
  );
  autos.watch(true);
  await settle();
  assert.equal(await autos.waiting(), true);
  await autos.press({ do: 'off', id: 'a', version: 1 });
  assert.deepEqual(calls.at(-1), ['schedule_act', { schedule_id: 'a', version: 1, action: 'off' }]);
  assert.deepEqual([last().items[0]?.enabled, last().busy, last().error], [false, null, null]);
  refuse = true;
  await autos.press({ do: 'run', id: 'a', version: 2 });
  assert.deepEqual([last().items[0]?.version, last().error], [3, '그사이 바뀌었어요']);
  autos.clear();
  assert.deepEqual([last().can, last().items], [false, []]);
});
