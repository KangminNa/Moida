import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CommandBook } from './command-book';
import { Hands, NO_CONFIRM } from './hands';
import { HubBooks } from './hub-books';
import { HubLink } from './hub-link';
import type { Socket } from './hub-link-options';
import { NO_L2 } from './l2';
import { Protocol } from './protocol';

// 명령 책 (T8c): 서버의 commands를 파일에 두고, 다음 hello에 판을 싣는다

const BOOK = {
  version: '3f2a9c0d11b2e4a7',
  commands: [
    {
      name: 'folder_list',
      summary: '폴더 안의 파일 · 폴더 보기',
      params: [{ name: 'path', summary: '절대 경로', required: true }],
      hands: ['files'],
      revision: 2,
      template: { scope: { hands: ['files'] }, steps: [] },
    },
  ],
};

class Fake implements Socket {
  readyState = 0;
  sent: { type: string; data: Record<string, unknown> }[] = [];
  private readonly on: Record<string, ((e: { data: unknown }) => void)[]> = {};
  addEventListener(type: string, fn: (e: { data: unknown }) => void): void {
    this.on[type] = [...(this.on[type] ?? []), fn];
  }
  send(text: string): void {
    const msg = JSON.parse(text);
    assert.deepEqual(Protocol.problems('up', msg), []);
    this.sent.push(msg);
  }
  close(): void {}
  open(): void {
    this.readyState = 1;
    for (const fn of this.on.open ?? []) fn({ data: null });
  }
  deliver(type: string, data: object): void {
    const msg = { type, id: crypto.randomUUID(), ts: new Date().toISOString(), data };
    assert.deepEqual(Protocol.problems('down', msg), []);
    for (const fn of this.on.message ?? []) fn({ data: JSON.stringify(msg) });
  }
}

function connect(home: string, seen: number[] = []): { socket: Fake; books: HubBooks } {
  const socket = new Fake();
  const books = new HubBooks(home, 'x', (commands) => seen.push(commands.length));
  const link = new HubLink({
    server: 'https://moida.example.com',
    token: 'tok',
    identity: { name: '노트북', os: 'linux', arch: 'x64', appVersion: '0.1.0' },
    hands: new Hands(),
    l2: NO_L2,
    confirm: NO_CONFIRM,
    socket: () => socket,
    books,
  });
  link.connect();
  socket.open();
  return { socket, books };
}

test('처음에는 판 없이 hello, 받은 책은 파일에 두고 다음 hello에 판을 싣는다', () => {
  const home = mkdtempSync(join(tmpdir(), 'book-'));
  const path = join(home, 'commands-x.json');
  const seen: number[] = [];
  const { socket, books } = connect(home, seen);
  assert.equal(socket.sent[0]?.type, 'hello');
  assert.equal('commandsVersion' in (socket.sent[0]?.data ?? {}), false);
  assert.equal(socket.sent[0]?.data.notesVersion, 'none', '사용법을 아는 앱이라고 알린다');

  socket.deliver('commands', BOOK);
  assert.deepEqual(seen, [0, 1]);
  assert.equal(books.commands.version, BOOK.version);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).commands[0].revision, 2);

  const note = { app: 'kakaotalk', site: '', revision: 2, lines: ['친구는 Ctrl+F로 찾는다.'] };
  socket.deliver('notes', { version: 'n1', notes: [note] });
  assert.deepEqual(books.notes.find({ app: 'kakaotalk', site: '' }), note);
  assert.equal(statSync(join(home, 'notes-x.json')).mode & 0o777, 0o600);

  const card = {
    app: 'x',
    site: '',
    name: '쪽지',
    revision: 1,
    when: 'w',
    steps: ['s'],
    done: 'd',
  };
  assert.equal(socket.sent[0]?.data.featuresVersion, 'none');
  socket.deliver('features', { version: 'f1', features: [card] });
  assert.deepEqual(books.notes.cards({ app: 'x', site: '' }), [card]);

  const next = connect(home).socket;
  assert.equal(next.sent[0]?.data.featuresVersion, 'f1');
  assert.equal(next.sent[0]?.data.commandsVersion, BOOK.version);
  assert.equal(next.sent[0]?.data.notesVersion, 'n1');
});

test('깨진 파일이면 빈 책으로 시작한다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'book-'));
  const book = new CommandBook(join(dir, 'missing.json'));
  assert.equal(book.version, null);
  assert.deepEqual(book.commands, []);
});

test('모양이 틀린 commands는 버린다 (판이 없다)', () => {
  const msg = {
    type: 'commands',
    id: crypto.randomUUID(),
    data: { version: 'v', commands: [{ name: 'x' }] },
  };
  assert.notDeepEqual(Protocol.problems('down', msg), []);
});
