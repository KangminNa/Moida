import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { AiProcess } from './ai-process';

// 앱으로 켜면 PATH가 짧아 CLI를 사람의 집 폴더(~/.local/bin)에서 찾는다. 일마다 HOME을 빈 폴더로 바꿔도 찾는 곳은 사람의 집이다
test('집 폴더에 설치한 CLI를 일의 HOME이 달라도 찾아 띄운다', {
  skip: process.platform === 'win32',
}, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'moida-find-'));
  const { HOME, PATH } = process.env;
  t.after(async () => {
    process.env.HOME = HOME;
    process.env.PATH = PATH;
    await rm(root, { recursive: true, force: true });
  });
  const person = join(root, 'person');
  const work = join(root, 'work');
  await mkdir(join(person, '.local', 'bin'), { recursive: true });
  await mkdir(work);
  const file = join(person, '.local', 'bin', 'moida-find-cli');
  await writeFile(file, '#!/bin/sh\necho "home=$HOME"\n');
  await chmod(file, 0o755);
  process.env.HOME = person;
  process.env.PATH = '/usr/bin:/bin';
  const lines: string[] = [];
  const env = { HOME: work, PATH: '/usr/bin:/bin' };
  const child = new AiProcess('moida-find-cli', [], work, env, '', (line) => lines.push(line));
  const end = await child.exited;
  assert.equal(end.spawnError, null);
  assert.deepEqual(lines, [`home=${work}`]);
});
