import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CommandBook } from './command-book';
import { Hands, NO_CONFIRM } from './hands';
import { HubLink, type Socket } from './hub-link';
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

function connect(book: CommandBook): Fake {
  const socket = new Fake();
  const link = new HubLink({
    server: 'https://moida.example.com',
    token: 'tok',
    identity: { name: '노트북', os: 'linux', arch: 'x64', appVersion: '0.1.0' },
    hands: new Hands(),
    l2: NO_L2,
    confirm: NO_CONFIRM,
    socket: () => socket,
    book,
  });
  link.connect();
  socket.open();
  return socket;
}

test('처음에는 판 없이 hello, 받은 책은 파일에 두고 다음 hello에 판을 싣는다', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'book-')), 'commands-x.json');
  const seen: number[] = [];
  const first = new CommandBook(path, (b) => seen.push(b.commands.length));
  const socket = connect(first);
  assert.equal(socket.sent[0]?.type, 'hello');
  assert.equal('commandsVersion' in (socket.sent[0]?.data ?? {}), false);

  socket.deliver('commands', BOOK);
  assert.deepEqual(seen, [1]);
  assert.equal(first.version, BOOK.version);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).commands[0].revision, 2);

  const again = new CommandBook(path);
  assert.equal(again.commands[0]?.name, 'folder_list');
  const next = connect(again);
  assert.equal(next.sent[0]?.data.commandsVersion, BOOK.version);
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
