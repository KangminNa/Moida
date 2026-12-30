import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import { mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { CodexCli } from './codex-cli';
import { CodexConfig } from './codex-config';
import { Job } from './job';
import { Json } from './json';
import { REPO_PROMPTS } from './testing/repo-prompts';

// Codex 어댑터: 작업마다 만드는 CODEX_HOME, 셸을 끈 설정, 넘기는 환경, 갱신된 자격 찾기.

const AUTH = JSON.stringify({
  OPENAI_API_KEY: null,
  tokens: {
    access_token: 'access-token-123456789',
    refresh_token: 'refresh-token-123456789',
    account_id: 'acct',
  },
});

let skills: string;

const job = (more: object = {}): Job =>
  Job.from(
    Json.of({
      task: { id: 'task-1', kind: 'general', title: '초안', payload: {} },
      instruction: '글을 써 주세요',
      agent: { name: '글쓰기', role: '', tool: 'codex' },
      run_token: 'run-token-secret',
      skill: 'moida-newsletter',
      ...more,
    }),
  );

before(async () => {
  skills = await mkdtemp(join(tmpdir(), 'codex-skills-'));
  await rm(join(skills, 'moida-newsletter'), { recursive: true, force: true });
  await writeFile(join(skills, 'README'), '');
  const dir = join(skills, 'moida-newsletter');
  await (await import('node:fs/promises')).mkdir(dir);
  await writeFile(
    join(dir, 'SKILL.md'),
    '---\nname: moida-newsletter\n---\n글은 save_article로 낸다.\n',
  );
});

after(async () => {
  await rm(skills, { recursive: true, force: true });
});

describe('Codex 설정', () => {
  test('셸을 끄고, 네트워크 없이 작업 폴더만 쓰고, MCP는 moida 하나에 토큰은 환경 변수로', () => {
    const toml = CodexConfig.toml('http://127.0.0.1:4000/mcp');
    for (const want of [
      'shell_tool = false',
      'unified_exec = false',
      'network_access = false',
      'sandbox_mode = "workspace-write"',
      'approval_policy = "never"',
      'web_search = "live"',
      'inherit = "core"',
      '[mcp_servers.moida]',
      'url = "http://127.0.0.1:4000/mcp"',
      'bearer_token_env_var = "MOIDA_RUN_TOKEN"',
    ])
      assert.ok(toml.includes(want), want);
    assert.equal(toml.includes('run-token'), false, '토큰은 파일에 쓰지 않는다');
    assert.equal(CodexConfig.toml(null).includes('mcp_servers'), false, '연결 확인은 MCP 없이');
    assert.ok(CodexConfig.toml(null).includes('web_search = "disabled"'), '연결 확인은 검색 없이');
  });

  test('작업 폴더의 .codex 설정은 믿지 않고, 바깥 도구 서버만 부를 수 있게 적는다', async () => {
    const cli = new CodexCli('codex', AUTH, 'http://x/mcp', skills);
    const tools = [{ name: 'notes', url: 'https://n.example/mcp', headers: {} }];
    const workspace = await cli.open(job({ tools }));
    try {
      const toml = await readFile(join(workspace.configDir, 'config.toml'), 'utf8');
      const folder = `[projects.${JSON.stringify(workspace.workDir)}]\ntrust_level = "untrusted"`;
      assert.ok(toml.includes(folder), toml);
      const outside = toml.split('[mcp_servers.x-notes]')[1] ?? '';
      assert.match(outside, /default_tools_approval_mode = "approve"/);
      const own = toml.split('[mcp_servers.moida]')[1]?.split('[')[0] ?? '';
      assert.doesNotMatch(own, /approval_mode/);
    } finally {
      await workspace.remove();
    }
  });

  test('사람 폴더에서 하는 일이면 그 폴더의 .codex 설정을 믿지 않는다', async () => {
    const cli = new CodexCli('codex', AUTH, 'http://x/mcp', skills);
    const folder = await realpath(await mkdtemp(join(tmpdir(), 'codex-folder-')));
    const chat = { chatId: 'c', turn: 1, workDir: folder };
    const task = { id: 'task-1', kind: 'general', title: '초안', payload: { chat } };
    const workspace = await cli.open(job({ task }));
    try {
      const toml = await readFile(join(workspace.configDir, 'config.toml'), 'utf8');
      const untrusted = `[projects.${JSON.stringify(folder)}]\ntrust_level = "untrusted"`;
      assert.ok(toml.includes(untrusted), toml);
    } finally {
      await workspace.remove();
      await rm(folder, { recursive: true });
    }
  });

  test('코드 러너 칸의 코드 작업만 셸을 연다: Codex sandbox는 끄고(칸이 벽) 셸에 환경을 넘긴다', () => {
    const toml = CodexConfig.toml('http://moida-server:4000/mcp', null, true);
    for (const want of [
      'shell_tool = true',
      'sandbox_mode = "danger-full-access"',
      'inherit = "all"',
      'approval_policy = "never"',
    ])
      assert.ok(toml.includes(want), want);
    assert.equal(toml.includes('workspace-write'), false);
  });

  test('모델 · 생각 강도는 맨 위 칸으로. 비었거나 Codex가 받지 않는 강도면 적지 않는다 (2차 7단계)', () => {
    const tuned = job({
      agent: { name: '글쓰기', role: '', tool: 'codex', model: 'gpt-5.1', effort: 'high' },
    });
    const toml = CodexConfig.toml('http://moida/mcp', null, false, tuned.runtime);
    assert.match(toml, /^model = "gpt-5.1"$/m);
    assert.match(toml, /^model_reasoning_effort = "high"$/m);
    assert.ok(toml.indexOf('model = ') < toml.indexOf('['), '표보다 앞');
    const odd = job({
      agent: { name: '글쓰기', tool: 'codex', model: 'x"\n[evil]', effort: 'max' },
    });
    const plain = CodexConfig.toml('http://moida/mcp', null, false, odd.runtime);
    assert.equal(plain.includes('model'), false, '모양이 틀린 모델 · 받지 않는 강도는 기본으로');
  });

  test('작업 자리: config/에 config.toml과 auth.json(600), Claude의 settings.json은 없다', async () => {
    const cli = new CodexCli('codex', AUTH, 'http://127.0.0.1:4000/mcp', skills);
    const workspace = await cli.open(job());
    try {
      assert.deepEqual((await readdir(workspace.configDir)).sort(), ['auth.json', 'config.toml']);
      assert.equal(statSync(join(workspace.configDir, 'auth.json')).mode & 0o777, 0o600);
      assert.equal(await readFile(join(workspace.configDir, 'auth.json'), 'utf8'), AUTH);
      assert.equal(await cli.changedCredential(workspace), null, '바뀌지 않았으면 null');
      const rotated = AUTH.replace('refresh-token-123456789', 'refresh-token-ROTATED-0001');
      await writeFile(join(workspace.configDir, 'auth.json'), rotated);
      assert.equal(await cli.changedCredential(workspace), rotated);
    } finally {
      await workspace.remove();
    }
  });

  test('넘기는 환경: CODEX_HOME과 빈 홈, 작업 토큰. 기기 토큰과 다른 키는 넘기지 않는다', async () => {
    const cli = new CodexCli('codex', AUTH, 'http://x/mcp', skills);
    const workspace = await cli.open(job());
    try {
      const env = cli.env(job(), workspace, {
        PATH: '/usr/bin',
        MOIDA_RUNNER_TOKEN: 'device-secret',
        OPENAI_API_KEY: 'sk-other',
        HOME: '/home/owner',
      });
      assert.equal(env.CODEX_HOME, workspace.configDir);
      assert.equal(env.HOME, workspace.homeDir);
      assert.equal(env.MOIDA_RUN_TOKEN, 'run-token-secret');
      assert.equal(env.PATH, '/usr/bin');
      assert.equal('MOIDA_RUNNER_TOKEN' in env, false);
      assert.equal('OPENAI_API_KEY' in env, false);
      assert.deepEqual(cli.args(workspace).slice(0, 3), ['exec', '--json', '--strict-config']);
      assert.equal(cli.args(workspace).at(-1), '-', '지시문은 표준 입력으로');
    } finally {
      await workspace.remove();
    }
  });

  test('스킬은 셸 없이 읽을 수 없어 지시문에 넣는다', () => {
    const prompt = job().prompt(REPO_PROMPTS, false, '글은 save_article로 낸다.');
    assert.match(prompt, /# 스킬: moida-newsletter/);
    assert.match(prompt, /save_article로 낸다/);
  });

  test('auth.json 안의 토큰은 로그에서 지울 값이다', () => {
    const cli = new CodexCli('codex', AUTH, 'http://x/mcp', skills);
    assert.deepEqual([...cli.secrets].sort(), [
      'access-token-123456789',
      'refresh-token-123456789',
    ]);
  });

  test('API 키 로그인(2026-12-01): auth.json은 OPENAI_API_KEY 한 줄, 키는 지울 값이고 되돌려 쓰지 않는다', async () => {
    const key = 'sk-proj-abcdefghijklmnopqrstuvwxyz';
    const auth = CodexCli.apiKeyAuth(key);
    assert.deepEqual(JSON.parse(auth), { OPENAI_API_KEY: key });
    const cli = new CodexCli('codex', auth, 'http://127.0.0.1:4000/mcp', skills, null, true);
    assert.deepEqual([...cli.secrets], [key]);
    const workspace = await cli.open(job());
    try {
      assert.equal(await readFile(join(workspace.configDir, 'auth.json'), 'utf8'), auth);
      await writeFile(join(workspace.configDir, 'auth.json'), '{"changed":true}');
      assert.equal(await cli.changedCredential(workspace), null);
    } finally {
      await workspace.remove();
    }
  });
});
