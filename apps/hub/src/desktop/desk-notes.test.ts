import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { VerbContext } from '../hands';
import type { AppFeature, AppNote, NoteBook } from '../note-book';
import type { DeskBrowser } from './desk-browser';
import { DeskNotes } from './desk-notes';
import type { DeskTabs } from './desk-tabs';
import type { PilotAct } from './pilot-answer';
import { TrailMask } from './trail-mask';

// 앱별 사용법 (V3b): 자리 찾기 · 알리기 · 자취에서 친 글과 받는 사람 빼기

type Sent = Record<string, unknown> & { trail: { say: string; acts: object[] }[] };

const KAKAO: AppNote = { app: 'kakaotalk', site: '', revision: 3, lines: ['검색은 Ctrl+F'] };
const MAIL: AppNote = { app: '', site: 'mail.example.com', revision: 1, lines: ['쓰기는 c'] };

const card = (name: string, over: Partial<AppFeature> = {}): AppFeature => ({
  app: 'messenger',
  site: '',
  name,
  revision: 2,
  when: `${name}가 필요할 때`,
  steps: ['봉투를 누른다', '새로 쓴다'],
  done: '새 줄이 보인다',
  ...over,
});

function setup(
  url: string | null = null,
  tabs = 1,
  feature: string | null = null,
  cards: readonly AppFeature[] = [],
  done: readonly string[] = [],
) {
  const sent: Sent[] = [];
  const worked: string[] = [];
  const book = {
    find: (p: { app: string; site: string }) =>
      [KAKAO, MAIL].find((n) => n.app === p.app && n.site === p.site) ?? null,
    cards: (p: { app: string; site: string }) =>
      cards.filter((c) => c.app === p.app && c.site === p.site),
    routines: { at: () => done.map((name) => ({ feature: name })) },
    send: (trail: Sent) => sent.push(trail),
    worked: (home: string) => worked.push(home),
  };
  const notes = new DeskNotes(
    { url: async () => url } as unknown as DeskBrowser,
    { of: async () => Array(tabs).fill({ n: 1, title: 't', active: true }) } as unknown as DeskTabs,
    { place: (x, y) => ({ x, y }) },
  );
  notes.use(book as unknown as NoteBook);
  const ctx = { scriptId: 's1', signal: new AbortController().signal } as VerbContext;
  return { notes, ctx, sent, worked, flight: notes.open(ctx, feature) };
}

const kakao = { window: 'k', app: 'KakaoTalk', title: '채팅' };
const chrome = { window: 'c', app: 'chrome', title: '메일' };
const click: PilotAct = { kind: 'click', x: 1, y: 1, on: '보내기' };

test('자리마다 한 번 알리고, 모델이 바뀌면 다시 알린다', async () => {
  const { flight } = setup('https://www.mail.example.com/u/0?q=secret');
  await flight.at(kakao);
  assert.deepEqual(flight.begin(), ['사용법 (kakaotalk, 참고): 검색은 Ctrl+F']);
  assert.equal(flight.more(), '');
  await flight.at(chrome);
  assert.match(flight.more(), /mail\.example\.com/);
  await flight.at(kakao);
  assert.equal(flight.more(), '');
  assert.equal(flight.begin().length, 1);
});

test('친 글 · 받는 사람은 자취에 없다', async () => {
  const { flight, sent } = setup();
  await flight.at(kakao);
  flight.begin();
  flight.did(
    '김민수에게 내일 회의라고 쓴다',
    [
      { kind: 'type', text: '내일 회의 3시, 비번 Qw12!' },
      { kind: 'double', x: 1, y: 1, on: '박영희 (개발팀)' },
      { ...click, on: '김민수 대화방' },
      { kind: 'send', to: '김민수', text: '내일 회의 3시', at: null },
      { kind: 'key', key: 'Control+f', why: '' },
      { kind: 'key', key: 'q', why: '' },
    ],
    null,
  );
  flight.end(true, 1, 1500.4);
  const [out] = sent;
  const text = JSON.stringify(out);
  for (const word of ['김민수', '내일', '회의', 'Qw12', '박영희'])
    assert.ok(!text.includes(word), word);
  assert.deepEqual([out?.app, out?.noteRevision, out?.ms, out?.ok], ['kakaotalk', 3, 1500, true]);
  assert.deepEqual(out?.trail[0]?.acts, [
    { kind: 'type' },
    { kind: 'double' },
    { kind: 'click', on: '[가림] 대화방' },
    { kind: 'send', key: 'enter' },
    { kind: 'key', key: 'Control+f' },
    { kind: 'key' },
  ]);
});

test('메일 주소와 긴 번호를 가린다', () => {
  const mask = new TrailMask([]);
  assert.equal(
    mask.text('a.b@example.com 010-1234-5678 위의 3번째 줄'),
    '[가림] [가림] 위의 3번째 줄',
  );
});

test('오래 일한 자리 하나의 차례만 보내고, 헛디딘 뒤 해냈으면 stuck', async () => {
  const { flight, sent, worked } = setup('https://mail.example.com/box/3?q=secret');
  await flight.at(kakao);
  flight.did('하나', [click], null);
  await flight.at(chrome);
  flight.did('둘', [click], 'out_of_scope');
  flight.did('셋', [click], null);
  flight.slip(true);
  flight.end(true, 3, 10);
  // 일한 사이트는 처음 주소만 적는다 (자주 쓰는 곳)
  assert.deepEqual(worked, ['https://mail.example.com']);
  assert.equal(sent[0]?.site, 'mail.example.com');
  assert.equal(sent[0]?.stuck, true);
  assert.deepEqual(
    sent[0]?.trail.map((t) => t.say),
    ['둘', '셋'],
  );
  assert.deepEqual(sent[0]?.trail[0]?.acts, [
    { kind: 'click', on: '보내기', failed: 'out_of_scope' },
  ]);
});

test('시크릿 창(탭을 읽을 수 없다) · 집 안 주소는 배우지 않는다', async () => {
  for (const { url, tabs } of [
    { url: 'https://mail.example.com/', tabs: 0 },
    { url: 'http://192.168.0.1/', tabs: 1 },
    { url: 'http://localhost:3000/', tabs: 1 },
    { url: null, tabs: 1 },
  ]) {
    const { flight, sent, worked } = setup(url, tabs);
    await flight.at(chrome);
    assert.deepEqual(flight.begin(), []);
    flight.did('하나', [click], null);
    flight.end(true, 1, 10);
    assert.deepEqual(sent, [], String(url));
    assert.deepEqual(worked, [], String(url));
  }
});

test('hub_look의 app: 앱이면 그 앱, 브라우저면 보이는 창의 사이트', async () => {
  const { notes, ctx } = setup('https://mail.example.com/');
  const windows = [
    { id: 'c', app: 'chrome', title: '메일', front: true, hidden: false },
    { id: 'p', app: 'edge', title: '[가림]', front: false, hidden: true },
  ];
  assert.equal((await notes.about('KakaoTalk.exe', windows, ctx))?.lines, KAKAO.lines);
  assert.equal((await notes.about('chrome', windows, ctx))?.lines, MAIL.lines);
  assert.equal(await notes.about('notepad', windows, ctx), null);
  assert.equal(await notes.about(undefined, windows, ctx), null);
});

test('hub_look의 note에는 해낸 일의 이름도 있다. 카드가 있는 것은 두 번 적지 않는다', async () => {
  const done = ['쪽지 답장', '읽지 않은 쪽지 보기'];
  const { notes, ctx } = setup(null, 1, null, [card('쪽지 답장')], done);
  const look = await notes.about('messenger', [], ctx);
  assert.deepEqual(
    look?.features.map((f) => f.name),
    ['쪽지 답장'],
  );
  assert.deepEqual(look?.done, ['읽지 않은 쪽지 보기']);
  assert.deepEqual((await notes.about('notepad', [], ctx))?.done, done);
});

const messenger = {
  window: 'm',
  app: 'Messenger',
  title: '쪽지함',
  rect: { x: 100, y: 0, w: 300, h: 300 },
};

test('고른 기능의 카드만 다 주고 나머지는 이름만, 자취에 그 카드와 누른 자리를 싣는다', async () => {
  const cards = [card('쪽지 보내기'), card('쪽지 답장', { revision: 5 })];
  const { flight, sent, notes, ctx } = setup(null, 1, '쪽지 답장', cards);
  await flight.at(messenger);
  const [text = ''] = flight.begin();
  assert.match(text, /\[쪽지 답장\] 언제: .* 하는 법: 1\. 봉투를 누른다 .*끝난 모습: 새 줄/);
  assert.match(text, /다른 기능: 쪽지 보내기\(/);
  assert.ok(!text.includes('[쪽지 보내기]'));
  flight.did(
    '연다',
    [
      { kind: 'click', x: 380, y: 10, on: '봉투' },
      { kind: 'click', x: 20, y: 10, on: '창 밖' },
      { kind: 'key', key: 'Escape', why: '' },
    ],
    null,
  );
  flight.end(true, 1, 10);
  assert.deepEqual([sent[0]?.feature, sent[0]?.featureRevision], ['쪽지 답장', 5]);
  assert.deepEqual(sent[0]?.trail[0]?.acts, [
    { kind: 'click', on: '봉투', where: '오른쪽 위' },
    { kind: 'click', on: '창 밖' },
    { kind: 'key', key: 'Escape' },
  ]);
  const look = await notes.about('messenger', [], ctx);
  assert.deepEqual(look?.features[0], { name: '쪽지 보내기', when: '쪽지 보내기가 필요할 때' });
});

test('고르지 않았으면 되는 만큼 다 주고, 본 카드로 세지 않는다', async () => {
  const long = Array.from({ length: 8 }, () => '가'.repeat(150));
  const cards = [1, 2, 3].map((n) => card(`기능 ${n}`, { steps: long }));
  const { flight, sent } = setup(null, 1, '없는 기능', cards);
  await flight.at(messenger);
  const [text = ''] = flight.begin();
  assert.ok(text.includes('[기능 1]') && !text.includes('[기능 2]'));
  assert.match(text, /다른 기능: 기능 2\(.* \/ 기능 3\(/);
  flight.did('연다', [click], null);
  flight.end(true, 1, 10);
  assert.equal(sent[0]?.feature, undefined);
});
