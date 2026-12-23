import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { zstdCompressSync } from 'node:zlib';
import { type PushCaller, PushedFiles, type PushReply, SessionFiles } from '@moida/transcript';
import { SessionImport } from './session-import';
import { SessionSkip } from './session-skip';

// 모으지 않을 폴더 (O5a): 뺀 폴더의 세션은 어느 길로도 서버에 닿지 않는다
let home: string;
let got: string[];
const ID = '0199a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5';
const server: PushCaller = {
  async call(_tool, given): Promise<PushReply> {
    const args = given as Record<string, unknown>;
    got.push(String(args.file_key));
    return { value: { toByte: Number(args.from_byte ?? 0) + bytes(args.data) } };
  },
};
const bytes = (data: unknown) => Buffer.from(String(data), 'base64').length;

function write(path: string, data: string | Buffer): void {
  mkdirSync(dirname(join(home, path)), { recursive: true });
  writeFileSync(join(home, path), data);
}
const claude = (folder: string, cwd: string | null, before = '') =>
  write(
    `.claude/projects/${folder}/s.jsonl`,
    `${before}{"type":"user"${cwd ? `,"cwd":${JSON.stringify(cwd)}` : ''}}\n`,
  );
const rollout = (n: number) =>
  `.codex/sessions/2026/12/18/rollout-2026-12-18T09-30-0${n}-${ID}${n}`;
const meta = (cwd: string) => `${JSON.stringify({ type: 'session_meta', payload: { cwd } })}\n`;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'hub-skip-'));
  got = [];
  claude('open', '/w/open');
  claude(
    'secret',
    '/w/secret/deep',
    `{"type":"file-history-snapshot","x":"${'가'.repeat(90_000)}"}\n`,
  );
  claude('near', '/w/secret-not');
  claude('unknown', null);
  write('.claude/projects/secret/s/subagents/a.jsonl', '{"type":"user","cwd":"/w/secret"}\n');
  write(`${rollout(1)}.jsonl`, meta('/w/secret'));
  write(`${rollout(2)}.jsonl.zst`, zstdCompressSync(Buffer.from(meta('/w/secret/x'))));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const skipOf = () => new SessionSkip(join(home, 'skip.json'), '/home/me');
const importer = (skip: SessionSkip) => {
  const pushed = new PushedFiles(home, 'pushed.json');
  return new SessionImport(
    new SessionFiles({}, home),
    () => pushed,
    server,
    () => {},
    (f) => skip.skips(f),
  );
};

test('목록이 비면 모두, 폴더를 빼면 그 아래의 세션과 폴더를 모르는 세션은 보내지 않는다', async () => {
  assert.equal(importer(skipOf()).scan().tools[0]?.files, 5);
  const skip = skipOf();
  skip.set('/w/secret/', true);
  const sessions = importer(skip);
  const tally = await sessions.run();
  assert.equal(tally?.sent, 2);
  assert.deepEqual([...new Set(got)].sort(), ['projects/near/s.jsonl', 'projects/open/s.jsonl']);
  assert.equal(sessions.view().tools[1]?.files, 0, 'Codex는 압축본도 본다');
  assert.ok(sessions.view().recent.every((r) => !r.name.includes('secret')));
  // 앱을 다시 켜도 지키고, 다시 모으기를 누르면 보낸다
  const again = skipOf();
  assert.deepEqual(again.view().folders, ['/w/secret']);
  again.set('/w/secret', false);
  assert.equal((await importer(again).run())?.sent, 5);
});

test('보내는 사이에 뺀 폴더도 보내지 않는다', async () => {
  const skip = skipOf();
  const sessions = importer(skip);
  const running = sessions.run();
  skip.set('/w', true);
  await running;
  assert.ok(new Set(got).size <= 2, '이미 보내던 둘까지만');
});

test('질문의 폴더: 하위는 막고 이름만 비슷한 폴더는 둔다. 모르면 목록이 있을 때만 막는다', () => {
  const skip = skipOf();
  assert.equal(skip.covers(null), false);
  skip.set('/w/secret', true);
  skip.set('relative/path', true);
  assert.deepEqual(skip.view().folders, ['/w/secret']);
  assert.deepEqual(
    ['/w/secret', '/w/secret/a/b', '/w/secret-not', '/w', null].map((c) => skip.covers(c)),
    [true, true, false, false, true],
  );
});

test('목록 파일이 깨졌으면 아무것도 보내지 않는다', async () => {
  writeFileSync(join(home, 'skip.json'), '{깨짐');
  assert.equal((await importer(skipOf()).run())?.sent, 0);
});

test('고를 폴더: 세션이 있던 폴더와 둘 이상을 담은 위 폴더 (홈 · 뿌리는 빼고)', () => {
  claude('home', '/home/me/a');
  claude('home2', '/home/me/b');
  const skip = skipOf();
  assert.equal(skip.view().seen, null);
  skip.look(new SessionFiles({}, home).find());
  const seen = new Map(skip.view().seen?.map((f) => [f.path, f.sessions]));
  assert.deepEqual([...seen.keys()].sort(), [
    '/home/me/a',
    '/home/me/b',
    '/w',
    '/w/open',
    '/w/secret',
    '/w/secret-not',
    '/w/secret/deep',
    '/w/secret/x',
  ]);
  assert.equal(seen.get('/w/secret'), 3);
});
