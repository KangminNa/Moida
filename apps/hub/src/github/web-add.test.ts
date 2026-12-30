import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Protocol, type UpType } from '../protocol';
import type { GetView, GithubView } from './add-project';
import type { GithubPress } from './github-press';
import { WebAdd } from './web-add';

// 웹의 프로젝트 추가 창 (docs/허브.md 5d-8장): 누른 것을 넘기고 지금 모습을 알린다. 보내는 것은 모두 프로토콜로 검사한다

const GET: GetView = {
  ...{ name: 'my-team/shop-web', to: '~/code/shop-web', own: false, step: 'receive', percent: 1 },
  ...{ error: null, free: null, folder: null, projectId: null, note: null },
};
const row = (n: number, about = '설명') => ({
  ...{ name: `my-team/r${n}`, closed: true, about, at: '2026-12-30T01:00:00Z', here: null },
});

function make() {
  let view: GithubView = {
    ...{ account: { state: 'in', code: null, error: null }, repos: [row(1)], loading: false },
    ...{ more: false, error: null, home: '~/code', get: null },
  };
  let connected = true;
  const pressed: GithubPress[] = [];
  const sent: GithubView[] = [];
  const web = new WebAdd({
    connected: () => connected,
    view: () => view,
    press: (p) => pressed.push(p),
  });
  const send = (type: UpType, data: Readonly<Record<string, unknown>>) => {
    const msg = Protocol.up(type, data);
    assert.ok(Buffer.byteLength(JSON.stringify(msg)) < 256 * 1024);
    sent.push(data as unknown as GithubView);
    return msg.id;
  };
  const id = '0193e000-0000-7000-8000-000000000001';
  return {
    ...{ web, pressed, sent },
    press: (data: Record<string, unknown>) => web.take({ type: 'github.press', id, data }, send),
    set: (over: Partial<GithubView>) => {
      view = { ...view, ...over };
      web.changed();
    },
    line: (on: boolean) => {
      connected = on;
    },
  };
}

test('웹이 누르기 전에는 알리지 않는다. 누르면 지금 것부터 답하고 넘긴다', () => {
  const m = make();
  m.set({ loading: true });
  assert.equal(m.sent.length, 0);
  assert.equal(m.press({ do: 'look' }), true);
  assert.deepEqual([m.sent.length, m.sent[0]?.repos?.length], [1, 1]);
  m.press({ do: 'get', repo: 'my-team/r1', as: 'r2' });
  assert.deepEqual(m.pressed, [{ do: 'look' }, { do: 'get', repo: 'my-team/r1', as: 'r2' }]);
});

test('운영체제의 창과 허용은 웹에서 누르지 못한다', () => {
  const m = make();
  for (const what of ['home', 'folder', 'answer', 'askAgain']) m.press({ do: what, ok: true });
  assert.deepEqual(m.pressed, []);
});

test('목록은 바뀐 때만 싣고, 받는 퍼센트는 모아서, 단계가 바뀌면 바로 알린다', async () => {
  const m = make();
  m.press({ do: 'look' });
  m.set({ get: GET });
  assert.deepEqual([m.sent.length, m.sent[1]?.repos], [2, null]);
  for (let percent = 2; percent < 60; percent++) m.set({ get: { ...GET, percent } });
  assert.equal(m.sent.length, 2);
  await new Promise((r) => setTimeout(r, WebAdd.GAP_MS + 100));
  assert.deepEqual([m.sent.length, m.sent[2]?.get?.percent], [3, 59]);
  m.set({ get: { ...GET, step: 'allow', percent: 100 } });
  assert.deepEqual([m.sent.length, m.sent[3]?.get?.step], [4, 'allow']);
  // 끊긴 사이의 것은 보내지 않고, 다시 붙어 웹이 물으면 지금 것을 목록까지
  m.line(false);
  m.set({ get: { ...GET, step: 'done', percent: 100, folder: '/code/shop-web' } });
  assert.equal(m.sent.length, 4);
  m.line(true);
  m.press({ do: 'look' });
  assert.deepEqual([m.sent[4]?.get?.step, m.sent[4]?.repos?.length], ['done', 1]);
});

test('긴 목록은 메시지 하나에 들어가게 자르고 더 있다고 알린다', () => {
  const m = make();
  const far = `/${'폴'.repeat(300)}`;
  m.set({
    repos: Array.from({ length: 300 }, (_, n) => ({ ...row(n, '가'.repeat(200)), here: far })),
  });
  m.press({ do: 'look' });
  const { repos, more } = m.sent[0] as GithubView;
  assert.ok(repos.length > 100 && repos.length < 300);
  assert.equal(more, true);
  assert.equal(repos[0]?.about.length, 100);
});
