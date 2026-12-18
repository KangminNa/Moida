import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HandError, type VerbContext } from '../hands';
import { Permits, type ScriptScope } from '../permits';
import { SecretMask } from '../secret-mask';
import { HubTransfers, type TransferClient } from '../transfers';
import { FilePaths } from './file-paths';
import { FileUndo } from './file-undo';
import { FilesHand } from './files-hand';

// 파일 손의 올리기 · 받기 (H3b): 범위 · 덮어쓰기와 되돌리기 · 서버의 거절 · 해시 확인

const ID = '0193e000-0000-7000-8000-00000000aa01';

function setup(client: TransferClient | null) {
  const base = mkdtempSync(join(tmpdir(), 'hub-transfer-'));
  const root = join(base, 'work');
  mkdirSync(root);
  mkdirSync(join(base, 'outside'));
  const permits = new Permits(false, [
    {
      id: '0193e000-0000-7000-8000-0000000000f1',
      hand: 'files',
      target: root,
      mode: 'write',
      localOff: false,
    },
  ]);
  const scope: ScriptScope = { hands: ['files'], folders: [root] };
  const ctx: VerbContext = {
    scriptId: 'script-1',
    signal: new AbortController().signal,
    site: () => true,
    allows: (t, m = 'read', hand = 'files') => permits.deny(scope, hand, t, m) === null,
    ask: async () => false,
  };
  const undo = new FileUndo(join(base, 'undo'));
  const hand = new FilesHand(new FilePaths(base), undo, new SecretMask({}), client);
  const call = (verb: string, args: Record<string, unknown>) =>
    hand.verbs[verb]?.run(args, ctx) as Promise<Record<string, unknown>>;
  return { base, root, undo, call };
}

const code = (p: Promise<unknown>) =>
  p.then(
    () => 'ok',
    (e) => (e instanceof HandError ? e.code : `throw:${(e as Error).message}`),
  );

/** 받은 것을 기억하고, 받기는 정해 둔 글을 쓴다 */
function fake(body = '새 글') {
  const sent: { scriptId: string; name: string }[] = [];
  const client: TransferClient = {
    upload: async (scriptId, _real, name) => {
      sent.push({ scriptId, name });
      return { transferId: ID, name, size: 3, mime: 'text/plain' };
    },
    download: async (_id, dest) => {
      await writeFile(dest, body, { flag: 'wx' });
      return Buffer.byteLength(body);
    },
  };
  return { client, sent };
}

test('send는 권한 안의 파일 하나만 그 스크립트 이름으로 올린다', async () => {
  const { client, sent } = fake();
  const { base, root, call } = setup(client);
  writeFileSync(join(root, 'a.png'), 'png');
  writeFileSync(join(base, 'outside', 'b.txt'), 'x');
  const out = await call('send', { path: `${root}/a.png` });
  assert.equal(out.transferId, ID);
  assert.deepEqual(sent, [{ scriptId: 'script-1', name: 'a.png' }]);
  assert.equal(await code(call('send', { path: root })), 'not_text');
  assert.equal(await code(call('send', { path: `${base}/outside/b.txt` })), 'out_of_scope');
  assert.equal(await code(call('send', { path: `${root}/없음.txt` })), 'not_found');
});

test('서버와 길이 없으면 no_hand', async () => {
  const { root, call } = setup(null);
  writeFileSync(join(root, 'a.txt'), 'a');
  assert.equal(await code(call('send', { path: `${root}/a.txt` })), 'no_hand');
});

test('receive는 create면 있는 파일을 두고, replace면 되돌리기 사본을 남기고 바꾼다', async () => {
  const { client } = fake('새 글');
  const { root, undo, call } = setup(client);
  const out = await call('receive', { transfer_id: ID, to: `${root}/r.txt` });
  assert.equal(out.bytes, Buffer.byteLength('새 글'));
  assert.equal(readFileSync(join(root, 'r.txt'), 'utf8'), '새 글');
  assert.equal(await code(call('receive', { transfer_id: ID, to: `${root}/r.txt` })), 'exists');
  writeFileSync(join(root, 'r.txt'), '옛 글');
  const replaced = await call('receive', { transfer_id: ID, to: `${root}/r.txt`, mode: 'replace' });
  assert.ok(typeof replaced.undo === 'string');
  assert.equal(readFileSync(join(root, 'r.txt'), 'utf8'), '새 글');
  assert.deepEqual(readdirSync(root), ['r.txt'], '임시 파일이 남지 않는다');
  // 되돌리기: 지금 파일도 사본으로 남기고 옛 글로
  const [item] = await undo.list();
  assert.equal(item?.path, `${root}/r.txt`);
  assert.equal(await undo.restore(item?.id ?? ''), true);
  assert.equal(readFileSync(join(root, 'r.txt'), 'utf8'), '옛 글');
  assert.equal((await undo.list()).length, 2);
  assert.equal(await undo.restore('없는 id'), false);
});

test('receive: 권한 밖 · 없는 폴더 · 모양이 틀린 transfer_id', async () => {
  const { client } = fake();
  const { base, root, call } = setup(client);
  assert.equal(
    await code(call('receive', { transfer_id: ID, to: `${base}/outside/x` })),
    'out_of_scope',
  );
  assert.equal(await code(call('receive', { transfer_id: ID, to: `${root}/없는/x` })), 'not_found');
  assert.equal(await code(call('receive', { transfer_id: 'x', to: `${root}/x` })), 'not_found');
  assert.equal(await code(call('receive', { transfer_id: ID, to: root })), 'exists');
});

test('HubTransfers: 해시를 실어 올리고, 받은 해시가 다르면 지운다', async () => {
  const seen: Record<string, string> = {};
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      seen.auth = String(req.headers.authorization);
      if (req.method === 'POST') {
        seen.url = String(req.url);
        seen.sha = String(req.headers['x-sha256']);
        seen.body = Buffer.concat(chunks).toString();
        res.writeHead(201, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ transferId: ID, name: 'a.txt', size: 5, mime: 'text/plain' }));
        return;
      }
      if (req.url?.endsWith('gone')) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ message: '지났어요' }));
        return;
      }
      const bad = req.url?.endsWith('bad');
      res.writeHead(200, { 'x-sha256': bad ? '0'.repeat(64) : sha('받은 글') });
      res.end('받은 글');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    const t = new HubTransfers(
      () => site,
      async () => 'tok',
    );
    const dir = mkdtempSync(join(tmpdir(), 'hub-http-'));
    writeFileSync(join(dir, 'a.txt'), 'hello');
    const signal = new AbortController().signal;
    const sent = await t.upload('s1', join(dir, 'a.txt'), 'a b.txt', signal);
    assert.equal(sent.transferId, ID);
    assert.equal(seen.url, '/api/hub/transfers?script=s1&name=a%20b.txt');
    assert.equal(seen.sha, sha('hello'));
    assert.equal(seen.body, 'hello');
    assert.equal(seen.auth, 'Bearer tok');
    assert.equal(await t.download('ok', join(dir, 'got'), signal), Buffer.byteLength('받은 글'));
    assert.equal(readFileSync(join(dir, 'got'), 'utf8'), '받은 글');
    assert.equal(await code(t.download('bad', join(dir, 'bad'), signal)), 'hash_mismatch');
    assert.equal(await code(t.download('gone', join(dir, 'gone'), signal)), 'expired');
    assert.deepEqual(readdirSync(dir).sort(), ['a.txt', 'got']);
  } finally {
    server.close();
  }
});

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
