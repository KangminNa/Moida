import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { BookFile } from './book-file';
import { type IconLabel, type IconMark, LabelBook } from './label-book';
import { IconMarks } from './page/icon-marks';

const mark = (over: Partial<IconMark> = {}): IconMark => ({
  ...{ tag: 'A', all: '1', id: '', link: '', art: 'a', cls: 'c', place: 'p' },
  ...over,
});

test('같은 이름이나 같은 아이콘을 다시 알려 주면 바꾸고, 파일에 남는다', (t) => {
  const home = mkdtempSync(join(tmpdir(), 'labels-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const open = () => new LabelBook(new BookFile(join(home, 'l.json'), 'labels'));
  const book = open();
  let told = 0;
  book.changed = () => {
    told += 1;
  };
  const label = { site: 'a.com', photo: '', at: '', chatId: null };
  book.learn({ ...label, name: '메신저', mark: mark() });
  book.learn({ ...label, name: '메신저', mark: mark({ all: '2' }) });
  book.learn({ ...label, name: '쪽지', mark: mark({ all: '2' }) });
  book.learn({ ...label, site: 'b.com', name: '쪽지', mark: mark({ all: '2' }) });
  assert.deepEqual(
    open().list.map((l) => [l.site, l.name, l.mark.all]),
    [
      ['b.com', '쪽지', '2'],
      ['a.com', '쪽지', '2'],
    ],
  );
  book.forget(LabelBook.id({ site: 'b.com', name: '쪽지' }));
  assert.equal(book.list.length, 1);
  assert.equal(told, 5);
  assert.equal(LabelBook.site('https://www.a.com/x'), 'a.com');
  assert.equal(LabelBook.site('about:blank'), '');
});

test('알아낸 이름은 사람이 알려 준 이름과 맞다고 한 이름을 덮지 않는다', () => {
  let list: readonly IconLabel[] = [];
  const file = {
    get list() {
      return list;
    },
    put: (_: string, next: readonly IconLabel[]) => {
      list = next;
    },
  };
  const book = new LabelBook(file as unknown as BookFile<IconLabel>);
  const base = { site: 'a.com', photo: '', at: '', chatId: null };
  const guess = { sure: true, menu: true };
  book.learn({ ...base, name: '메신저', mark: mark() });
  book.guess({ ...base, name: '쪽지', mark: mark(), guess });
  book.guess({ ...base, name: '메신저', mark: mark({ all: '2' }), guess });
  assert.deepEqual(
    list.map((l) => [l.name, l.mark.all]),
    [['메신저', '1']],
  );
  book.guess({ ...base, name: '일정', mark: mark({ all: '3' }), guess });
  book.guess({ ...base, name: '달력', mark: mark({ all: '3' }), guess: { ...guess, yes: true } });
  book.guess({ ...base, name: '예약', mark: mark({ all: '3' }), guess: { ...guess, yes: true } });
  assert.deepEqual(
    list.map((l) => l.name),
    ['달력', '메신저'],
  );
  book.learn({ ...base, name: '근태', mark: mark({ all: '3' }) });
  assert.deepEqual([list[0]?.name, list[0]?.guess], ['근태', undefined]);
});

test('똑같은 것, 이름표가 같은 하나, 셋 가운데 둘이 같은 하나를 찾고 헷갈리면 찾지 않는다', () => {
  const find = (want: IconMark, ...have: IconMark[]) =>
    IconMarks.find(
      want,
      have.map((m, i) => [i, m] as const),
    );
  const other = mark({ all: '9', art: 'x', cls: 'x', place: 'x' });
  assert.deepEqual(find(mark(), other, mark()), [1]);
  assert.deepEqual(find(mark({ id: 'i' }), other, { ...other, id: 'i' }), [1]);
  assert.deepEqual(find(mark({ link: 'l' }), { ...other, link: 'l' }, { ...other, link: 'l' }), []);
  assert.deepEqual(find(mark(), other, mark({ all: '3', cls: 'new' })), [1]);
  assert.deepEqual(find(mark(), other, mark({ all: '3', cls: 'new', art: 'new' })), []);
  const near = mark({ all: '3', cls: 'new' });
  assert.deepEqual(find(mark(), near, near), []);
  assert.deepEqual(find(mark(), mark({ tag: 'DIV', all: '3' })), []);
});
