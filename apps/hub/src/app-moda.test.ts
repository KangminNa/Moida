import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { AppModa } from './app-moda';
import type { LocalScripts } from './local/local-scripts';
import type { RunnerSpawn } from './moda-runner';
import { OwnClaude } from './own-claude';

class FakeChild extends EventEmitter {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  killed = 0;
  kill(): boolean {
    this.killed += 1;
    return true;
  }
}

test('러너는 서버가 이 컴퓨터를 안 뒤에 뜬다. 다시 붙어도 하나, 로그인을 바꾸면 바로 다시', async () => {
  const children: FakeChild[] = [];
  const launch: RunnerSpawn = () => {
    const child = new FakeChild();
    children.push(child);
    return child as unknown as ReturnType<RunnerSpawn>;
  };
  const claude = new OwnClaude(join(mkdtempSync(join(tmpdir(), 'app-moda-')), 'claude.json'));
  const files = { main: '/app/runner/main.js', skills: '/app/skills' };
  const moda = new AppModa(() => {}, claude, files, launch);
  const login = () =>
    moda.start('https://moida.example', () => Promise.resolve('tok'), {} as LocalScripts);
  const tokens = ['a', 'b'].map((c) => `sk-ant-oat01-${c.repeat(24)}`);
  try {
    login();
    assert.equal(children.length, 0, 'welcome 전에는 일을 묻지 않는다');
    moda.useClaude(tokens[0] as string);
    assert.equal(children.length, 0, 'welcome 전에 로그인을 바꿔도');
    moda.join();
    moda.join();
    assert.equal(children.length, 1, '다시 붙어도 하나');
    moda.useClaude(tokens[1] as string);
    assert.deepEqual([children.length, children[0]?.killed], [2, 1], '새 로그인으로 바로 다시');
    login();
    assert.equal(children.length, 2, '다시 로그인하면 새 연결의 welcome을 기다린다');
    moda.join();
    assert.equal(children.length, 3);
  } finally {
    moda.stop();
  }
});
