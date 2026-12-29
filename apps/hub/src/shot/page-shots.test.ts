import assert from 'node:assert/strict';
import { mkdtempSync, utimesSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HandError, type VerbContext } from '../hands';
import { SecretMask } from '../secret-mask';
import type { ShotAbout } from '../transfers';
import { PageShots, type ShotsView } from './page-shots';
import { ShotBook } from './shot-book';
import type { Photo } from './shot-page';

// 전후 사진 (docs/허브.md 5d-3장): 고치기 전은 남고 고친 뒤는 새것으로. 서버가 받지 못해도 앱과 Moda는 본다

const CHAT = '0193e000-0000-7000-8000-0000000000c1';
const photo = (width: number, more: Partial<Photo> = {}): Photo => ({
  width,
  height: 800,
  jpeg: Buffer.from(`사진 ${width}`),
  wide: 0,
  status: 200,
  errors: [],
  blocked: 0,
  more: false,
  ...more,
});

async function setup(t: { after: (fn: () => void) => void }) {
  const server = createServer((_req, res) => res.end('ok')).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  t.after(() => server.close());
  const port = (server.address() as AddressInfo).port;
  const dir = mkdtempSync(join(tmpdir(), 'hub-shots-'));
  const w = {
    port,
    dir,
    said: `Local: http://localhost:10\nLocal: http://127.0.0.1:${port}/` as string | null,
    next: [photo(1280), photo(390, { wide: 184, errors: ['토큰 hunter2hunter2'] })],
    shot: [] as string[],
    sent: [] as ShotAbout[],
    refuse: false,
    rivalId: null as string | null,
    views: [] as ShotsView[],
    book: new ShotBook(dir),
  };
  const shots = new PageShots(
    { said: () => w.said, cwdOf: () => '/repo' },
    {
      shoot: async (url) => {
        w.shot.push(url);
        return w.next;
      },
    },
    w.book,
    {
      shot: async (_script, about) => {
        if (w.refuse) throw new Error('404');
        w.sent.push(about);
        return { chatId: CHAT, rivalId: w.rivalId };
      },
    },
    new SecretMask({ MY_SECRET: 'hunter2hunter2' }),
    (view) => w.views.push(view),
  );
  const ctx = (scriptId: string): VerbContext => ({
    scriptId,
    chat: CHAT,
    signal: AbortSignal.timeout(5000),
    site: () => true,
    allows: () => true,
    ask: async () => false,
  });
  return { w, shots, ctx };
}

const failOf = async (p: Promise<unknown>): Promise<string> =>
  p.then(
    () => assert.fail('실패해야 해요'),
    (e: unknown) => (e instanceof HandError ? e.code : String(e)),
  );

test('전 → 후 → 다시 후: 앞은 남고 뒤만 바뀐다', async (t) => {
  const { w, shots, ctx } = await setup(t);
  shots.look(CHAT, null);
  assert.deepEqual(w.views.at(-1)?.shots, []);
  const args = { proc_id: 'p1', path: '/login', port: w.port };
  const before = (await shots.take({ ...args, when: 'before' }, ctx('s1'))) as {
    photos: Photo[];
    web: boolean;
    others: string[];
  };
  assert.equal(w.shot[0], `http://127.0.0.1:${w.port}/login`);
  assert.equal(before.web, true);
  assert.deepEqual(before.others, ['http://localhost:10']);
  assert.ok(!JSON.stringify(before).includes('hunter2hunter2'), '오류 글의 비밀값은 가린다');
  assert.equal(before.photos[0]?.jpeg, undefined, '사진은 결과가 아니라 taken으로');
  assert.equal(shots.taken('s1').length, 2);
  assert.equal(shots.taken('s1').length, 0, '한 번만');

  for (const note of ['버튼이 칸을 넘음', '']) {
    w.next = [photo(1280), photo(390)];
    await shots.take({ ...args, when: 'after', note }, ctx('s2'));
  }
  const view = w.views.at(-1);
  assert.deepEqual(
    view?.shots.map((s) => [s.side, s.width, s.wide, s.note]),
    [
      ['before', 1280, 0, '버튼이 칸을 넘음'],
      ['before', 390, 184, '버튼이 칸을 넘음'],
      ['after', 1280, 0, null],
      ['after', 390, 0, null],
    ],
  );
  assert.equal(view?.url, `http://127.0.0.1:${w.port}/login`);
  assert.deepEqual(w.sent.map((s) => [s.side, s.errors, s.note]).slice(0, 4), [
    ['before', 0, null],
    ['before', 1, null],
    ['after', 0, '버튼이 칸을 넘음'],
    ['after', 0, '버튼이 칸을 넘음'],
  ]);
});

test('사람이 다시 찍고, 서버가 꺼지면 알려 준다', async (t) => {
  const { w, shots, ctx } = await setup(t);
  await shots.take({ proc_id: 'p1', path: '/', port: w.port, when: 'before' }, ctx('s1'));
  w.refuse = true;
  await shots.again(CHAT, '/');
  assert.deepEqual([w.views.some((v) => v.busy), w.views.at(-1)?.busy], [true, false]);
  assert.equal(w.views.at(-1)?.shots.length, 4, '서버가 거절해도 앱에는 남는다');
  w.said = null;
  shots.changed();
  assert.equal(w.views.at(-1)?.url, null);
  await shots.again(CHAT, '/');
  assert.match(w.views.at(-1)?.error ?? '', /꺼져 있어요/);
  assert.equal(w.views.at(-1)?.busy, false);
  assert.equal(await failOf(shots.take({ proc_id: 'p1' }, ctx('s3'))), 'no_proc');
});

test('다른 서버로는 가지 않는다', async (t) => {
  const { w, shots, ctx } = await setup(t);
  const args = { proc_id: 'p1', port: w.port };
  assert.equal(await failOf(shots.take({ ...args, path: '//evil.com' }, ctx('s'))), 'out_of_scope');
  assert.equal(await failOf(shots.take({ ...args, when: 'later' }, ctx('s'))), 'not_found');
  assert.deepEqual(w.shot, []);
});

test('7일이 지난 사진은 앱을 켤 때 지운다', async (t) => {
  const { w, shots, ctx } = await setup(t);
  await shots.take({ proc_id: 'p1', port: w.port }, ctx('s1'));
  assert.ok(new ShotBook(w.dir).read(CHAT));
  const old = new Date(Date.now() - 8 * 86_400_000);
  utimesSync(join(w.dir, `${CHAT}.json`), old, old);
  assert.equal(new ShotBook(w.dir).read(CHAT), null);
  assert.equal(new ShotBook(w.dir).read('../../etc/passwd'), null);
});

test('같은 대화의 후보들은 사진이 섞이지 않고, 견줄 때는 고친 뒤의 가장 좁은 화면', async (t) => {
  const { w, shots, ctx } = await setup(t);
  const [a, b] = ['0193e000-0000-7000-8000-0000000000a1', '0193e000-0000-7000-8000-0000000000b2'];
  const args = { proc_id: 'p1', path: '/login', port: w.port };
  for (const [i, id] of [a, b].entries()) {
    w.rivalId = id;
    w.next = [photo(1280), photo(390)];
    await shots.take({ ...args, when: 'before' }, ctx(`before${i}`));
    assert.equal(shots.after(id), null, '고치기 전의 사진은 결과가 아니다');
    w.next = [photo(1280), photo(390, { wide: i * 100, jpeg: Buffer.from(id) })];
    await shots.take({ ...args, when: 'after' }, ctx(`after${i}`));
  }
  const seen = [a, b].map((id) => shots.after(id));
  assert.deepEqual(
    seen.map((s) => [s?.path, s?.image, s?.sizes.map((z) => z.wide)]),
    [
      ['/login', Buffer.from(a).toString('base64'), [0, 0]],
      ['/login', Buffer.from(b).toString('base64'), [100, 0]],
    ],
  );
  assert.equal(shots.after(CHAT), null);
});
