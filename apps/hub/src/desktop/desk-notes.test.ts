import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { VerbContext } from '../hands';
import type { AppNote, NoteBook } from '../note-book';
import type { DeskBrowser } from './desk-browser';
import { DeskNotes } from './desk-notes';
import type { DeskTabs } from './desk-tabs';
import type { PilotAct } from './pilot-answer';
import { TrailMask } from './trail-mask';

// 앱별 사용법 (V3b): 자리 찾기 · 알리기 · 자취에서 친 글과 받는 사람 빼기

type Sent = Record<string, unknown> & { trail: { say: string; acts: object[] }[] };

const KAKAO: AppNote = { app: 'kakaotalk', site: '', revision: 3, lines: ['검색은 Ctrl+F'] };
const MAIL: AppNote = { app: '', site: 'mail.example.com', revision: 1, lines: ['쓰기는 c'] };

function setup(url: string | null = null, tabs = 1) {
  const sent: Sent[] = [];
  const book = {
    find: (p: { app: string; site: string }) =>
      [KAKAO, MAIL].find((n) => n.app === p.app && n.site === p.site) ?? null,
    send: (trail: Sent) => sent.push(trail),
  };
  const notes = new DeskNotes(
    { url: async () => url } as unknown as DeskBrowser,
    { of: async () => Array(tabs).fill({ n: 1, title: 't', active: true }) } as unknown as DeskTabs,
  );
  notes.use(book as unknown as NoteBook);
  const ctx = { scriptId: 's1', signal: new AbortController().signal } as VerbContext;
  return { notes, ctx, sent, flight: notes.open(ctx) };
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
  const { flight, sent } = setup('https://mail.example.com/');
  await flight.at(kakao);
  flight.did('하나', [click], null);
  await flight.at(chrome);
  flight.did('둘', [click], 'out_of_scope');
  flight.did('셋', [click], null);
  flight.slip(true);
  flight.end(true, 3, 10);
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
    const { flight, sent } = setup(url, tabs);
    await flight.at(chrome);
    assert.deepEqual(flight.begin(), []);
    flight.did('하나', [click], null);
    flight.end(true, 1, 10);
    assert.deepEqual(sent, [], String(url));
  }
});

test('hub_look의 app: 앱이면 그 앱, 브라우저면 보이는 창의 사이트', async () => {
  const { notes, ctx } = setup('https://mail.example.com/');
  const windows = [
    { id: 'c', app: 'chrome', title: '메일', front: true, hidden: false },
    { id: 'p', app: 'edge', title: '[가림]', front: false, hidden: true },
  ];
  assert.equal(await notes.about('KakaoTalk.exe', windows, ctx), KAKAO);
  assert.equal(await notes.about('chrome', windows, ctx), MAIL);
  assert.equal(await notes.about('notepad', windows, ctx), null);
  assert.equal(await notes.about(undefined, windows, ctx), null);
});
