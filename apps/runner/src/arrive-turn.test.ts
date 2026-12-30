import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { ClaudeCli } from './claude-cli';
import { CodexCli } from './codex-cli';
import { ExternalMcp } from './external-mcp';
import { GeminiCli } from './gemini-cli';
import { Job } from './job';
import { Json } from './json';

// 새것이 와서 시작한 회차 (docs/허브.md 8p장): 남이 쓴 글을 읽고 저절로 도는 일이라 어느 엔진이든 읽기만 한다.
// 사람이 이어서 시킨 회차(pull 없음)는 평소대로다

const job = (tool: string, pull?: string): Job =>
  Job.from(
    Json.of({
      task: {
        id: 't1',
        kind: 'general',
        title: '쪽지',
        payload: { chat: { chatId: 'c1', turn: 2, ...(pull && { pull }) } },
      },
      instruction: '새것을 읽는다',
      agent: { name: 'Moda', role: '', tool },
      run_token: 'run-token',
      tools: [{ name: 'cal', url: 'https://cal.example.com/mcp', headers: {} }],
    }),
    [ExternalMcp.pc('http://127.0.0.1:4100/mcp', 's'.repeat(43), 't1')],
  );

const args = ['http://s/mcp', '/skills'] as const;

/** 값 하나인 옵션 */
const option = (list: readonly string[], name: string): string =>
  String(list[list.indexOf(name) + 1]);

describe('새것이 와서 시작한 회차는 읽기만 한다', () => {
  test('바깥 도구는 빼고, 앱의 도구에는 읽기만 하는 표시를 붙인다', () => {
    // 답장이 와서 시작한 회차도 같다: 상대가 쓴 글이 깨운다
    for (const pull of ['arrive', 'reply']) {
      const { runtime } = job('claude', pull);
      assert.equal(runtime.readOnly, true);
      assert.deepEqual(
        runtime.tools.map((t) => [t.server, t.headers['X-Moida-Read'], t.headers['X-Moida-Task']]),
        [['x-pc', pull, 't1']],
      );
      assert.doesNotMatch(runtime.tools[0]?.promptLines ?? '', /pc_run|pc_do|pc_act/);
    }
    const plain = job('claude').runtime;
    assert.equal(plain.readOnly, false);
    assert.deepEqual(
      plain.tools.map((t) => [t.server, t.headers['X-Moida-Read']]),
      [
        ['x-cal', undefined],
        ['x-pc', undefined],
      ],
    );
  });

  test('Claude: 읽기 · 찾기만, 쓰기 · 셸 · 웹 검색 없이', async () => {
    for (const pull of ['arrive', 'reply', undefined]) {
      const cli = new ClaudeCli('claude', 'oauth', ...args);
      const workspace = await cli.open(job('claude', pull));
      try {
        const list = cli.args(workspace);
        const read = pull !== undefined;
        assert.equal(
          option(list, '--tools'),
          read ? 'Read,Glob,Grep' : 'Read,Write,Edit,WebSearch',
        );
        assert.equal(option(list, '--permission-mode'), read ? 'default' : 'acceptEdits');
        const mcp = await readFile(workspace.mcpConfigPath, 'utf8');
        assert.equal(mcp.includes('X-Moida-Read'), read);
        assert.equal(mcp.includes('x-cal'), !read);
      } finally {
        await workspace.remove();
      }
    }
  });

  test('Codex: read-only sandbox, 웹 검색 없이', async () => {
    for (const pull of ['arrive', 'reply', undefined]) {
      const cli = new CodexCli('codex', '{}', ...args);
      const workspace = await cli.open(job('codex', pull));
      try {
        const mode = pull ? 'read-only' : 'workspace-write';
        assert.equal(option(cli.args(workspace), '--sandbox'), mode);
        const toml = await readFile(join(workspace.configDir, 'config.toml'), 'utf8');
        assert.ok(toml.includes(`sandbox_mode = "${mode}"`));
        assert.ok(toml.includes(`web_search = "${pull ? 'disabled' : 'live'}"`));
        assert.equal(toml.includes('X-Moida-Read'), pull !== undefined);
      } finally {
        await workspace.remove();
      }
    }
  });

  test('Gemini: 읽는 내장 도구만', async () => {
    const cli = new GeminiCli('gemini', 'key', ...args);
    const workspace = await cli.open(job('gemini', 'arrive'));
    try {
      const file = join(workspace.configDir, '.gemini', 'settings.json');
      const { tools } = JSON.parse(await readFile(file, 'utf8'));
      for (const name of ['write_file', 'replace', 'run_shell_command', 'google_web_search']) {
        assert.ok(tools.exclude.includes(name), name);
        assert.ok(!tools.core.includes(name), name);
      }
      assert.ok(tools.core.includes('read_file'));
    } finally {
      await workspace.remove();
    }
    const plain = GeminiCli.settings('http://s/mcp') as { tools: { core?: string[] } };
    assert.equal(plain.tools.core, undefined);
  });
});
