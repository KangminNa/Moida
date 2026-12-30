import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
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
  assert.equal(forks.find(id(1)), shop);
  assert.ok(forks.find(id(2)));
  assert.equal(forks.find(id(3)), null, '하위 에이전트의 파일');
  assert.equal(forks.find(id(4)), null);
  for (const odd of ['', '../x', `../${id(1)}`]) assert.equal(forks.find(odd), null);
  skip.set('/w/diary', true);
  assert.equal(forks.find(id(2)), null, '모으지 않을 폴더');
  assert.equal(forks.find(id(1)), shop);
});
