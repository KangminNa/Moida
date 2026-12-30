import assert from 'node:assert/strict';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { AiTool } from './ai-tool';
import { ClaudeCli } from './claude-cli';
import { GeminiCli } from './gemini-cli';
import { Job } from './job';
import { Json } from './json';
import { REPO_PROMPTS } from './testing/repo-prompts';

// 받아 온 저장소에 든 AI 도구 설정(.claude/settings.json · .gemini/settings.json · .env)은 그 저장소가 정한 것이다.
// 작업 폴더로 골랐다고 그 안의 명령이나 환경 변수가 쓰이면 안 된다. 규칙 글(CLAUDE.md · GEMINI.md)만 읽는다
describe('작업 폴더의 AI 도구 설정', () => {
  let root: string;
  let folder: string;
  let bin: string;

  before(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'moida-repo-settings-')));
    folder = await mkdtemp(join(root, 'repo-'));
    bin = join(root, 'cli');
    // 어디서 어떤 인자로 켜졌는지 적고 끝나는 CLI
    const code = `#!${process.execPath}
let said = '';
process.stdin.on('data', (d) => { said += d; }).on('end', () => {
  const { CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: rules } = process.env;
  const ran = { cwd: process.cwd(), args: process.argv.slice(2), said, rules };
  require('node:fs').writeFileSync(${JSON.stringify(join(root, 'ran.json'))}, JSON.stringify(ran));
});
`;
    await writeFile(bin, code, { mode: 0o755 });
  });
  after(() => rm(root, { recursive: true, force: true }));

  const ran = async (cli: AiTool, workDir: string | null) => {
    const chat = { chatId: 'c', turn: 1, ...(workDir === null ? {} : { workDir }) };
    const job = Job.from(
      Json.of({
        task: { id: 't', kind: 'general', title: '일', payload: { chat } },
        instruction: '읽어 줘',
        agent: { name: 'Moda', role: '', tool: cli.id },
        run_token: 'run-token',
      }),
    );
    const workspace = (await cli.open(job)).workIn(job.workDir);
    try {
      await cli.start(job, workspace, REPO_PROMPTS, () => {}).exited;
      const text = await readFile(join(root, 'ran.json'), 'utf8');
      return { ...JSON.parse(text), own: await realpath(workspace.ownDir) } as {
        cwd: string;
        args: string[];
        said: string;
        rules?: string;
        own: string;
      };
    } finally {
      await workspace.remove();
    }
  };

  test('Claude: 설정은 러너가 쓴 것만 읽고, 규칙 글은 폴더를 더해 읽는다', async () => {
    const { cwd, args, rules } = await ran(
      new ClaudeCli(bin, 'token', 'https://m.test/mcp'),
      folder,
    );
    assert.equal(cwd, folder);
    assert.equal(args[args.indexOf('--setting-sources') + 1], 'user');
    assert.equal(args[args.indexOf('--add-dir') + 1], folder);
    assert.equal(rules, '1');
  });

  test('Gemini: 러너의 빈 폴더에서 켜고 사람 폴더는 더해서 연다', async () => {
    const { cwd, args, said, own } = await ran(
      new GeminiCli(bin, 'key', 'https://m.test/mcp', ''),
      folder,
    );
    assert.equal(cwd, own);
    assert.equal(args[args.indexOf('--include-directories') + 1], folder);
    assert.ok(said.startsWith(`작업 폴더는 ${folder}입니다`), said.slice(0, 80));
  });

  test('Gemini: 사람 폴더가 없는 일은 그대로', async () => {
    const { cwd, args, said, own } = await ran(
      new GeminiCli(bin, 'key', 'https://m.test/mcp', ''),
      null,
    );
    assert.equal(cwd, own);
    assert.equal(args.includes('--include-directories'), false);
    assert.doesNotMatch(said, /^작업 폴더는/);
  });
});
