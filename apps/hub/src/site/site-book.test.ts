import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import type { SavedApi } from './site-book';
import { SiteBook } from './site-book';
import { kin } from './site-ear';

// 배운 읽기 API의 책 (docs/허브.md 8o장): 서버가 받기 전의 것은 앱을 껐다 켜도 남고 다시 보낸다

const home = mkdtempSync(join(tmpdir(), 'site-book-'));
after(() => rmSync(home, { recursive: true, force: true }));

const api = (id: string, name = id, what = '읽기'): SavedApi => ({
  id,
  site: 'mail.example.com',
  name,
  what,
  plan: {
    method: 'GET',
    origin: 'https://mail.example.com',
    path: '/api/notes',
    body: null,
    slots: [],
    fields: [{ at: 'items[].title', type: 'text' }],
  },
});

test('서버가 받기 전의 것은 남고, 다시 켜면 다시 보내고, 받으면 끝난다', () => {
  const first = new SiteBook(home, 'a');
  first.put(api('one'));
  first.put(api('two'));
  first.take('v1', [api('one'), api('old')]);
  assert.deepEqual(first.list.map((a) => a.id).sort(), ['old', 'one', 'two']);
  first.remove('old');
  first.take('v1', [api('one'), api('old')]);
  assert.deepEqual(first.list.map((a) => a.id).sort(), ['one', 'two'], '지운 것이 돌아오지 않는다');

  const again = new SiteBook(home, 'a');
  assert.equal(again.version, 'v1');
  const sent: string[] = [];
  again.sendBy((type, data) => sent.push(`${type} ${data.id}`));
  assert.deepEqual(sent.sort(), ['site.api two', 'site.api.off old']);
  let changed = 0;
  again.changed = () => {
    changed++;
  };
  again.take('v2', [api('two'), api('one')]);
  assert.equal(changed, 1);
  const last = new SiteBook(home, 'a');
  last.sendBy((type) => sent.push(type));
  assert.equal(sent.length, 2, '서버가 받은 것은 다시 보내지 않는다');
  assert.deepEqual([last.version, last.of('mail.example.com').length], ['v2', 2]);
});

test('다시 배운 것은 서버의 옛것이 덮지 않는다', () => {
  const book = new SiteBook(home, 'b');
  book.take('v1', [api('one')]);
  book.put(api('one', 'one', '새로 배움'));
  book.take('v2', [api('one')]);
  assert.equal(book.list[0]?.what, '새로 배움');
});

test('같은 회사의 주소만 배운다', () => {
  assert.ok(kin('www.example.com', 'api.example.com'));
  assert.ok(kin('mail.example.co.kr', 'example.co.kr'));
  assert.ok(kin('127.0.0.1:80', '127.0.0.1:80'));
  for (const [a, b] of [
    ['a.example.co.kr', 'b.other.co.kr'],
    ['www.example.com', 'stats.tracker.com'],
    ['127.0.0.1:80', '127.0.0.1:81'],
    ['localhost', 'other'],
  ] as const)
    assert.equal(kin(a, b), false, `${a} ${b}`);
});
