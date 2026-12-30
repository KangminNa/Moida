import assert from 'node:assert/strict';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { EngineAdapters } from './engine-adapter';
import { RunnerAbility } from './runner-ability';
import { RunnerConfig } from './runner-config';

// 러너가 서버에 알리는 것: 일할 수 있는 AI, 웹 로그인을 돌릴 수 있는 CLI, 이 컴퓨터의 로그인.

let bin: string;

/** bin 폴더에 실행 파일을 하나 둔다 */
async function tool(name: string, mode = 0o755): Promise<string> {
  const path = join(bin, name);
  await writeFile(path, '#!/bin/sh\n');
  await chmod(path, mode);
  return path;
}

const config = (cli: string, codex: string, token: string | null = null) =>
  new RunnerConfig(
    'http://localhost',
    'device',
    token === null ? {} : { claude: token },
    { claude: cli, codex },
    '/없는',
  );

before(async () => {
  bin = await mkdtemp(join(tmpdir(), 'ability-'));
});

after(async () => {
  await rm(bin, { recursive: true, force: true });
});

describe('러너가 할 수 있는 것', () => {
  test('설치된 CLI만 알린다. 일과 웹 로그인 모두 Claude · Codex', async () => {
    const claude = await tool('claude');
    const codex = await tool('codex');
    const path = `${bin}:${process.env.PATH}`;
    const ability = RunnerAbility.detect(config(claude, codex), { PATH: path });
    assert.deepEqual(ability.tools, ['claude', 'codex']);
    if (process.platform === 'linux') assert.deepEqual(ability.signinTools, ['claude', 'codex']);
    assert.deepEqual(ability.ownLogins, []);
  });

  test('경로가 없거나 실행할 수 없는 파일은 없는 것이다. PATH에서도 찾는다', async () => {
    await tool('codex');
    const plain = await tool('not-executable', 0o644);
    const path = `${bin}:${process.env.PATH}`;
    const ability = RunnerAbility.detect(config('/없는/claude', 'codex'), { PATH: path });
    assert.deepEqual(ability.tools, ['codex']);
    if (process.platform === 'linux') assert.deepEqual(ability.signinTools, ['codex']);
    assert.equal(RunnerAbility.installed(plain, ''), false);
    assert.equal(RunnerAbility.installed('codex', path), true);
    assert.equal(RunnerAbility.installed('codex', ''), false);
  });

  test('환경 변수의 Claude 토큰은 이 컴퓨터의 로그인이다', async () => {
    const claude = await tool('claude');
    const ability = RunnerAbility.detect(config(claude, '/없는/codex', 'env-token'), {
      PATH: process.env.PATH,
    });
    assert.deepEqual(ability.ownLogins, ['claude']);
    assert.deepEqual(ability.toArgs().own_logins, ['claude']);
    assert.match(ability.line, /일할 수 있는 AI: claude/);
  });

  test('코드 러너 칸: 칸 번호를 로그에 알리고 브라우저 작업은 받지 않는다. next_jobs에는 싣지 않는다', async () => {
    const claude = await tool('claude');
    const slot = new RunnerConfig(
      'http://localhost',
      null,
      {},
      { claude, codex: '/없는/codex' },
      '/없는',
      '/run/moida-code/pairing',
      'http://browser:9222',
      '1',
    );
    const ability = RunnerAbility.detect(slot, { PATH: process.env.PATH });
    assert.equal(ability.sandbox, true);
    assert.equal(ability.browser, false, '칸에는 브라우저 작업을 주지 않는다');
    assert.match(ability.line, /코드 러너 칸 1: 코드 작업만 받음/);
    assert.equal('sandbox' in ability.toArgs(), false, '칸인지는 서버가 기기로 정한다');
    assert.equal(RunnerAbility.detect(config(claude, '/없는/codex')).sandbox, false);
  });
});

describe('실행 기록에 남기는 것', () => {
  test('CLI 버전은 --version의 첫 줄, 실행하지 못하면 뺀다. 빌드는 MOIDA_RUNNER_BUILD가 먼저', async () => {
    const claude = join(bin, 'claude-v');
    await writeFile(claude, '#!/bin/sh\necho "2.1.302 (Claude Code)"\necho 둘째줄\n');
    await chmod(claude, 0o755);
    const ability = RunnerAbility.detect(config(claude, '/없는/codex'), {
      PATH: process.env.PATH,
      MOIDA_RUNNER_BUILD: 'abc1234',
    });
    assert.deepEqual(ability.cliVersions, { claude: '2.1.302 (Claude Code)' });
    assert.equal(ability.runnerBuild, 'abc1234');
    assert.deepEqual(ability.toArgs().cli_versions, { claude: '2.1.302 (Claude Code)' });
    assert.equal(ability.toArgs().runner_build, 'abc1234');
    assert.equal(ability.toArgs().connector_check, true, '커넥터 확인은 AI 없이 어느 러너든');
    assert.equal(RunnerAbility.versionOf('/없는/실행파일', {}), null);
  });

  test('도중에 온 말을 듣는 엔진: Claude Code 2.1.302 · Codex 0.164.0부터. 버전을 모르면 듣지 못한다', () => {
    const [claude, codex, gemini] = ['claude', 'codex', 'gemini'].map((name) =>
      EngineAdapters.of(name),
    );
    assert.ok(claude && codex && gemini);
    const hears = (version: string | null) => EngineAdapters.hears(claude, version);
    assert.deepEqual(
      ['2.1.302 (Claude Code)', '2.1.358 (Claude Code)', '2.2.0', '3.0.1'].map(hears),
      [true, true, true, true],
    );
    assert.deepEqual(['2.1.301', '2.0.999', '1.9.400', '', null].map(hears), Array(5).fill(false));
    assert.deepEqual(
      ['codex-cli 0.164.0', 'codex-cli 0.180.0', 'codex-cli 0.163.9'].map((v) =>
        EngineAdapters.hears(codex, v),
      ),
      [true, true, false],
    );
    assert.equal(EngineAdapters.hears(gemini, '9.9.9'), false);
  });
});
