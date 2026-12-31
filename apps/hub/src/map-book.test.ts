import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type TestContext, test } from 'node:test';
import { BookFile } from './book-file';
import { mapsView } from './desktop/open-maps';
import type { IconLabel } from './label-book';
import { MapBook, type MapSpot, ROW } from './map-book';
import { readPage } from './page/page-answer';

// 사이트 지도의 책 (docs/허브.md 8n-6장)

const press = (...names: string[]): MapSpot[] => names.map((name) => ({ kind: 'press', name }));
const label = (site: string, name: string, all: string): IconLabel => ({
  ...{ site, name, photo: '', at: '', chatId: null, guess: { sure: false, menu: false } },
  mark: { tag: 'A', all, id: '', link: '', art: '', cls: '', place: '' },
});

function make(t: TestContext) {
  const home = mkdtempSync(join(tmpdir(), 'maps-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  return () =>
    new MapBook(
      new BookFile(join(home, 'm.json'), 'places'),
      new BookFile(join(home, 'i.json'), 'icons'),
    );
}

test('다시 본 자리는 전에 본 것과 합치고 파일에 남는다', (t) => {
  const open = make(t);
  const book = open();
  let told = 0;
  book.changed = () => {
    told += 1;
  };
  book.saw('a.com', [{ path: ['결재'], opens: press('문서 작성', '받은 문서') }]);
  book.saw('a.com', [
    { path: ['결재'], opens: press('문서 작성', '보관함') },
    { path: ['결재', '문서 작성'], opens: press('지출 결의서') },
  ]);
  book.saw('b.com', [{ path: ['일정'], opens: press('팀 일정') }]);
  book.saw('', [{ path: ['x'], opens: press('y') }]);
  assert.equal(told, 3);
  const places = open().of('a.com');
  assert.deepEqual(
    places.map((p) => [p.path.join('>'), p.opens.map((o) => o.name)]),
    [
      ['결재>문서 작성', ['지출 결의서']],
      ['결재', ['문서 작성', '보관함', '받은 문서']],
    ],
  );
  assert.deepEqual(mapsView(open()).items, [
    { site: 'b.com', count: 1 },
    { site: 'a.com', count: 2 },
  ]);
});

test('글에는 눌러 보지 않은 메뉴에 ?를 붙이고, 이름이 있는지부터 답하게 한다', (t) => {
  const book = make(t)();
  assert.equal(book.lines('a.com'), '');
  book.saw('a.com', [
    { path: ['결재'], opens: press('문서 작성', '받은 문서') },
    {
      path: ['결재', '문서 작성'],
      opens: [
        { kind: 'field', name: '제목' },
        { kind: 'select', name: '종류', options: ['지출', '휴가'] },
        ...press('임시 저장'),
      ],
    },
    { path: ['일정', ROW], opens: press('시간 변경') },
  ]);
  const text = book.lines('a.com');
  assert.match(text, /\n- "결재" → "문서 작성" "받은 문서"\?\n/);
  assert.match(text, /"결재" > "문서 작성" → "임시 저장", 칸 "제목", 고르기 "종류"\(지출 · 휴가\)/);
  assert.match(text, /"일정" > \(목록의 줄\) → "시간 변경"/);
  assert.match(text, /"지도에 있음:"으로.*"지도에 없음:"으로/);
  const many = Array.from({ length: 200 }, (_, i) => ({
    path: [`메뉴 ${i}`],
    opens: press('가'.repeat(24), '나'.repeat(24)),
  }));
  book.saw('a.com', many);
  assert.ok(book.lines('a.com').length < 4200);
  assert.equal(book.of('a.com').length, 120);
});

test('없어진 이름은 그 뒤의 자리까지 지우고, 사이트를 지우면 아이콘 이름도 지운다', (t) => {
  const book = make(t)();
  book.saw('a.com', [
    { path: ['결재'], opens: press('문서 작성', '받은 문서') },
    { path: ['결재', '문서 작성'], opens: press('지출 결의서') },
  ]);
  let told = 0;
  book.changed = () => {
    told += 1;
  };
  book.lost('a.com', ['결재'], '없던 이름');
  book.lost('b.com', ['결재'], '문서 작성');
  assert.equal(told, 0, '바뀐 것이 없으면 쓰지 않는다');
  book.lost('a.com', ['결재'], '문서 작성');
  assert.deepEqual(
    book.of('a.com').map((p) => p.opens.map((o) => o.name)),
    [['받은 문서']],
  );
  book.named([label('a.com', '결재', '1'), label('b.com', '결재', '1')]);
  book.named([label('a.com', '문서', '1')]);
  assert.deepEqual(
    book.icons('a.com').map((l) => [l.name, l.guess]),
    [['문서', { sure: false, menu: false }]],
    '눌러 본 적이 있어도 짐작의 확실함은 올리지 않는다',
  );
  book.unnamed('a.com', (l) => l.name === '다른 이름');
  assert.equal(book.icons('a.com').length, 1);
  book.forget('a.com');
  assert.deepEqual([book.of('a.com'), book.icons('a.com')], [[], []]);
  assert.equal(book.icons('b.com').length, 1);
});

test('지도를 보고 먼저 판단한 말은 사람에게 보이는 말에서 뺀다', () => {
  const say = (text: string) => readPage(JSON.stringify({ say: text, do: [{ press: 1 }] }))?.say;
  assert.equal(say('지도에 있음: 결재로 가기'), '결재로 가기');
  assert.equal(say('지도에 없음. 문서 작성부터'), '문서 작성부터');
  assert.equal(say('지도에 없음:'), '');
  assert.equal(say('지도를 열기'), '지도를 열기');
});
