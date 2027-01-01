import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { AppMessage } from '../app-message';
import { BookFile } from '../book-file';
import { MapBook, type MapPlace } from '../map-book';
import type { PageWire } from '../page/page-wire';
import { HubWalks, type WalkBooks, type WalkedSite, type WalksView } from './hub-walks';
import type { SiteWalk, WalkEnd } from './site-walk';
import { type SiteVisits, VisitBook } from './visit-book';
import { pressWalk, type WalkPress, walkPress } from './walk-press';

// 메뉴 알아보기의 시작 · 멈춤 · 기억 (docs/허브.md 8n-9장)과 일한 사이트 세기 (docs/MCP.md 13.9)

const URL_GW = 'https://gw.example.com/main';

function books(t: TestContext): { home: string; open: () => WalkBooks } {
  const home = mkdtempSync(join(tmpdir(), 'walks-'));
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 5 }));
  return {
    home,
    open: () => ({
      maps: new MapBook(
        new BookFile<MapPlace>(join(home, 'maps.json'), 'maps'),
        new BookFile(join(home, 'marks.json'), 'marks'),
      ),
      walks: new BookFile<WalkedSite>(join(home, 'walks.json'), 'walks'),
      visits: new VisitBook(new BookFile<SiteVisits>(join(home, 'visits.json'), 'visits')),
    }),
  };
}

function walks(go: typeof SiteWalk.go, more: { wire?: PageWire | null; check?: () => void } = {}) {
  const views: WalksView[] = [];
  const hub = new HubWalks(
    {
      wire: async () => (more.wire === undefined ? ({} as PageWire) : more.wire),
      used: () => {},
      check: more.check ?? (() => {}),
      labels: () => [],
      eyes: null,
      wait: async () => {},
    },
    go,
  );
  hub.changed = (view) => views.push(view);
  return { hub, last: () => views.at(-1) as WalksView, views };
}

const end = (more: Partial<WalkEnd>): WalkEnd => ({
  ...{ why: 'done', pages: 3, ms: 9000, shut: [{ name: '로그아웃', why: 'leave' }], ...more },
});

test('누르면 시작해 본 화면을 세고, 끝나면 이 컴퓨터에 기억한다', async (t) => {
  const { open } = books(t);
  const { hub, last, views } = walks(async (_wire, _url, _tools, _signal, told) => {
    told?.(2);
    return end({});
  });
  const mine = open();
  hub.use(mine);
  await hub.start(URL_GW);
  assert.ok(views.some((v) => v.now?.site === 'gw.example.com' && v.now.pages === 2));
  assert.deepEqual([last().now, last().items.length, last().items[0]?.pages], [null, 1, 3]);
  assert.ok(hub.knows('gw.example.com'));
  const again = walks(async () => end({}));
  again.hub.use(open());
  assert.equal(again.last().items[0]?.site, 'gw.example.com', '앱을 다시 켜도');

  const day = { kind: 'select', name: '종류', options: ['연차', '반차'] } as const;
  const opens = [day, { kind: 'field', name: '날짜' }, { kind: 'press', name: '신청' }] as const;
  mine.maps.saw('gw.example.com', [{ path: ['근태', '휴가 신청'], opens }]);
  hub.see('gw.example.com');
  assert.deepEqual(last().see?.places, [
    { path: ['근태', '휴가 신청'], fields: ['종류(연차 · 반차)', '날짜'] },
  ]);
  hub.forget('gw.example.com');
  assert.deepEqual([last().items, last().see], [[], null]);
});

test('한 번에 하나만 하고, 멈추기는 바로 듣는다', async (t) => {
  let runs = 0;
  const { hub, last } = walks((_wire, _url, _tools, signal) => {
    runs += 1;
    return new Promise((done) =>
      signal.addEventListener('abort', () => done(end({ why: 'stopped', pages: 1 }))),
    );
  });
  hub.use(books(t).open());
  const going = hub.start(URL_GW);
  await hub.start('https://other.example.com/');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual([runs, last().now?.site], [1, 'gw.example.com']);
  walkPress(hub, { do: 'stop' });
  await going;
  assert.deepEqual([last().now, last().items[0]?.why], [null, 'stopped']);
});

test('본 화면이 없으면 기억하지 않고 까닭을 보인다', async (t) => {
  const mine = books(t).open();
  const say = async (why: WalkEnd['why']) => {
    const { hub, last } = walks(async () => end({ why, pages: 0 }));
    hub.use(mine);
    await hub.start(URL_GW);
    assert.equal(last().items.length, 0);
    return last().error?.text ?? null;
  };
  assert.match((await say('login')) ?? '', /로그인하고 다시/);
  assert.match((await say('empty')) ?? '', /메뉴를 찾지 못했어요/);
  assert.equal(await say('stopped'), null);
  const off = walks(async () => assert.fail('열지 않는다'), { wire: null });
  off.hub.use(mine);
  await off.hub.start(URL_GW);
  assert.match(off.last().error?.text ?? '', /Chrome에 연결하지 못했어요/);
  const ours = walks(async () => assert.fail('열지 않는다'), {
    check: () => {
      throw new Error('Moida의 화면');
    },
  });
  ours.hub.use(mine);
  await ours.hub.start(URL_GW);
  assert.equal(ours.last().error?.site, 'gw.example.com');
});

test('일한 사이트: 2주에 네 번부터 자주 쓰는 곳이고, 이어서 한 것은 한 번으로 세고, 넘긴 곳은 다시 나오지 않는다', (t) => {
  const { open } = books(t);
  const { visits } = open();
  const now = new Date('2027-01-15T09:00:00Z');
  const ago = (days: number, minutes = 0) =>
    new Date(now.getTime() - days * 86_400_000 + minutes * 60_000);
  for (const at of [ago(20), ago(5), ago(3), ago(3, 10), ago(1)])
    visits.came('https://www.gw.example.com/secret/path?q=1', at);
  assert.deepEqual(visits.often(now), [], '2주 안에 세 번');
  visits.came('https://www.gw.example.com/', now);
  assert.deepEqual(visits.often(now), [
    { site: 'gw.example.com', url: 'https://www.gw.example.com/', times: 4 },
  ]);
  visits.decline('gw.example.com');
  visits.came('https://www.gw.example.com/', now);
  assert.deepEqual(visits.often(now), []);
  assert.deepEqual(open().visits.often(now), [], '다시 켜도');
});

test('화면이 보낸 줄: 모양이 틀리면 버린다', () => {
  const got: WalkPress[] = [];
  const say = (msg: object) =>
    pressWalk(AppMessage.read(JSON.stringify({ type: 'walk', ...msg })) as AppMessage, {
      walk: (p) => got.push(p),
    });
  say({ do: 'start', url: URL_GW });
  say({ do: 'start', url: 'javascript:alert(1)' });
  say({ do: 'start' });
  say({ do: 'stop' });
  say({ do: 'see', site: 'gw.example.com' });
  say({ do: 'see', site: null });
  say({ do: 'rm' });
  assert.deepEqual(got, [
    { do: 'start', url: URL_GW },
    { do: 'stop' },
    { do: 'see', site: 'gw.example.com' },
    { do: 'see', site: null },
  ]);
});
