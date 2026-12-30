import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { zstdCompressSync } from 'node:zlib';
import { SessionFiles } from '@moida/transcript';
import { ForkFiles } from './fork-files';
import { SessionSkip } from './session-skip';

// 터미널에서 연 세션의 파일 찾기 (docs/허브.md 5p-7)
const home = mkdtempSync(join(tmpdir(), 'moida-fork-'));
after(() => rmSync(home, { recursive: true, force: true }));

const id = (n: number) => `0000000${n}-0000-4000-8000-000000000000`;
const put = (path: string, cwd: string): string => {
  const file = join(home, '.claude', 'projects', path);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ type: 'user', cwd })}\n`);
  return file;
};

test('번호가 같은 세션의 파일만 준다. 하위 에이전트 · 뺀 폴더 · 이상한 번호는 주지 않는다', () => {
  const skip = new SessionSkip(join(home, 'skip.json'), home);
  const forks = new ForkFiles(skip, new SessionFiles({}, home));
  const shop = put(`-w-shop/${id(1)}.jsonl`, '/w/shop');
  put(`-w-diary/${id(2)}.jsonl`, '/w/diary');
  put(`-w-shop/${id(1)}/subagents/${id(3)}.jsonl`, '/w/shop');
  const find = (session: string) => forks.find(session, 'claude_code');
  assert.deepEqual(find(id(1)), [shop]);
  assert.equal(find(id(2)).length, 1);
  assert.deepEqual(find(id(3)), [], '하위 에이전트의 파일');
  assert.deepEqual(find(id(4)), []);
  assert.deepEqual(forks.find(id(1), 'codex'), [], '다른 도구의 세션');
  for (const odd of ['', '../x', `../${id(1)}`]) assert.deepEqual(find(odd), []);
  skip.set('/w/diary', true);
  assert.deepEqual(find(id(2)), [], '모으지 않을 폴더');
  assert.deepEqual(find(id(1)), [shop]);
});

test('Codex는 가른 세션이 가리키는 앞 세션까지 준다. 압축본 · Moida에서 가져온 것도 찾는다', () => {
  const codex = join(home, '.codex', 'sessions');
  const roll = (at: string, n: number, cwd: string, from: object = {}, zst = false) => {
    const file = join(codex, at, `rollout-2026-12-30T01-02-03-${id(n)}.jsonl${zst ? '.zst' : ''}`);
    mkdirSync(join(file, '..'), { recursive: true });
    const head = { type: 'session_meta', payload: { id: id(n), cwd, ...from } };
    const text = Buffer.from(`${JSON.stringify(head)}\n{"type":"event_msg"}\n`);
    writeFileSync(file, zst ? zstdCompressSync(text) : text);
    return file;
  };
  const skip = new SessionSkip(join(home, 'skip-codex.json'), home);
  const files = new SessionFiles({}, home);
  const forks = new ForkFiles(skip, files);
  const find = (n: number) => forks.find(id(n), 'codex');
  const day = join('2026', '12', '30');
  const first = roll(day, 1, '/w/shop', {}, true);
  const moda = roll('moida', 2, '/w/shop', { forked_from_id: id(1) });
  const base = { forked_from_id: id(2), history_base: { thread_id: id(2) } };
  const last = roll(day, 3, '/w/shop', base);
  assert.deepEqual(find(1), [first]);
  assert.deepEqual(find(3), [last, moda, first]);
  assert.deepEqual(find(9), []);
  assert.deepEqual(
    files
      .find('codex')
      .map((f) => f.path)
      .sort(),
    [first, last].sort(),
    'Moida에서 가져온 것은 다시 모으지 않는다',
  );
  // 앞 세션이 없거나 뺀 폴더의 것이면 있는 것만. 서로 가리켜도 끝난다
  const loop = roll(day, 5, '/w/shop', { forked_from_id: id(6) });
  assert.deepEqual(find(5), [loop]);
  const back = roll(day, 6, '/w/diary', { forked_from_id: id(5) });
  assert.deepEqual(find(5), [loop, back]);
  skip.set('/w/diary', true);
  assert.deepEqual(find(5), [loop]);
  assert.deepEqual(find(6), []);
});
