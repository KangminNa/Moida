import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PushReply } from '@moida/transcript';
import { AppMessage } from '../app-message';
import { pressConnect } from './connect-press';
import { type ConnectPress, type ConnectsView, HubConnects } from './hub-connects';

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};
const site = (id: string, more: object = {}) => ({
  ...{ id, name: '그룹웨어', url: 'https://gw.example.com/', site: 'gw.example.com' },
  ...{ reads: ['쪽지함'], watchMinutes: 10, ...more },
});
type Answers = Record<string, () => PushReply | Promise<PushReply>>;

function screen(answers: Answers, loggedIn = true) {
  const calls: [string, unknown][] = [];
  const views: ConnectsView[] = [];
  const opened: string[] = [];
  const all: Answers = {
    services_here: () => ({
      value: {
        can_add: true,
        services: [{ id: 's1', title: 'Notion', kind: 'mcp', state: 'ready' }, {}],
      },
    }),
    sites_here: () => ({ value: { sites: [site('a')] } }),
    ...answers,
  };
  const connects = new HubConnects(
    {
      call: async (tool, args) => {
        calls.push([tool, args]);
        return (all[tool] as () => PushReply)();
      },
    },
    () => loggedIn,
    (view) => views.push(view),
    (q) => opened.push(q),
    () => new Promise(() => {}),
  );
  return { connects, calls, opened, last: () => views.at(-1) as ConnectsView };
}

test('화면을 열면 서비스와 사이트를 읽는다. 모르는 모양은 버린다', async () => {
  const { connects, last, calls } = screen({});
  connects.press({ do: 'open' });
  connects.press({ do: 'open' });
  await settle();
  assert.equal(calls.length, 2, '한 번만');
  const { can, canAdd, services, sites } = last();
  assert.deepEqual([can, canAdd, services.length], [true, true, 1]);
  assert.deepEqual([sites[0]?.reads, sites[0]?.watchMinutes], [['쪽지함'], 10]);
});

test('도구가 없는 서버에는 화면이 없다', async () => {
  const none = { refused: { message: '없는 도구', scope: 'tool' } } as unknown as PushReply;
  const { connects, last } = screen({ sites_here: () => none });
  connects.press({ do: 'open' });
  await settle();
  assert.equal(last().can, false);
});

test('찾는 사이 다시 찾으면 앞의 답은 버린다', async () => {
  const waits: ((reply: PushReply) => void)[] = [];
  const { connects, last } = screen({
    service_find: () => new Promise<PushReply>((done) => waits.push(done)),
  });
  connects.press({ do: 'open' });
  await settle();
  connects.press({ do: 'find', q: 'jira' });
  connects.press({ do: 'find', q: ' notion ' });
  assert.deepEqual([last().asked, last().found], ['notion', null]);
  const official = { title: 'Notion', publisher: 'notion.com', official: true, login: 'oauth' };
  waits[1]?.({ value: { title: 'Notion', official, others: [], site: null } });
  await settle();
  waits[0]?.({ value: { title: 'Jira', official: null, others: [] } });
  await settle();
  assert.deepEqual([last().found?.title, last().found?.official?.login], ['Notion', 'oauth']);
  connects.press({ do: 'find', q: '' });
  assert.deepEqual([last().asked, last().found], [null, null]);
});

test('사이트를 더하면 목록으로 돌아가고, 거절이면 까닭을 보인다', async () => {
  let refuse = false;
  const { connects, calls, last } = screen({
    service_find: () => ({ value: { title: null, official: null, others: [], site: null } }),
    site_add: () =>
      refuse
        ? ({ refused: { message: '이미 더한 사이트예요' } } as unknown as PushReply)
        : { value: { sites: [site('a'), site('b')] } },
  });
  connects.press({ do: 'open' });
  await settle();
  connects.press({ do: 'find', q: 'gw.example.com' });
  await settle();
  connects.press({ do: 'site', name: '그룹웨어', url: 'gw.example.com' });
  await settle();
  assert.deepEqual([last().sites.length, last().asked, last().busy], [2, null, false]);
  refuse = true;
  connects.press({ do: 'site', name: '', url: 'gw.example.com' });
  await settle();
  assert.deepEqual([last().error, last().sites.length], ['이미 더한 사이트예요', 2]);
  assert.deepEqual(calls.at(-1), ['site_add', { name: '', url: 'gw.example.com' }]);
});

test('팀원의 앱은 서비스를 찾지 않고 적은 주소를 사이트로 더한다', async () => {
  const { connects, calls, last } = screen({
    services_here: () => ({ value: { services: [], can_add: false } }),
  });
  connects.press({ do: 'open' });
  await settle();
  connects.press({ do: 'find', q: 'gw.example.com' });
  assert.deepEqual([last().found?.site, last().found?.official], ['gw.example.com', null]);
  assert.equal(
    calls.some(([tool]) => tool === 'service_find'),
    false,
  );
});

test('로그인하지 않았으면 묻지 않고, 로그아웃하면 비운다', async () => {
  const out = screen({}, false);
  out.connects.press({ do: 'open' });
  out.connects.press({ do: 'find', q: 'x' });
  await settle();
  assert.deepEqual(out.calls, []);
  const { connects, last } = screen({});
  connects.press({ do: 'open' });
  await settle();
  connects.clear();
  assert.deepEqual([last().can, last().sites], [false, []]);
});

test('화면이 보낸 줄: 모양이 틀리면 버린다', () => {
  const got: ConnectPress[] = [];
  const say = (msg: object) =>
    pressConnect(AppMessage.read(JSON.stringify(msg)) as AppMessage, {
      connect: (p) => got.push(p),
    });
  say({ do: 'find', q: 'jira' });
  say({ do: 'find', q: 'x'.repeat(301) });
  say({ do: 'site' });
  say({ do: 'site', url: 'a.example.com' });
  say({ do: 'drop', id: '../x' });
  say({ do: 'rm' });
  assert.deepEqual(got, [
    { do: 'find', q: 'jira' },
    { do: 'site', url: 'a.example.com', name: '' },
  ]);
});
