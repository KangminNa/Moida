import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, beforeEach, describe, mock, test } from 'node:test';
import { AgentUser } from './agent-user';
import { Runner, RunnerHalted } from './runner';
import { RunnerConfig } from './runner-config';

// 러너의 고리를 가짜 MCP 서버에 붙여 본다. 도구마다 불린 횟수와 실어 보낸 값을 센다.

type Call = { tool: string; args: Record<string, unknown> };

const NO_TOKEN = 'AI 토큰을 아직 넣지 않았어요. 콘솔의 AI 메뉴에서 넣어 주세요';

let server: Server;
let url: string;
let calls: Call[];
/** 도구 하나의 답. 없으면 일이 없다고 답한다 */
let answers: Record<string, (res: ServerResponse) => void>;
const log = mock.method(console, 'log', () => {});

const result = (res: ServerResponse, structuredContent: object) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { structuredContent } }));
};

const refusal = (res: ServerResponse, code: string, message: string) => {
  const content = [{ type: 'text', text: JSON.stringify({ code, message }) }];
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { isError: true, content } }));
};

const status = (res: ServerResponse, code: number) => {
  res.writeHead(code);
  res.end('{}');
};

const noToken = (res: ServerResponse) => refusal(res, 'rule_violation', NO_TOKEN);

const aiTest = {
  task: { id: 'task-1', kind: 'ai_test', title: '연결 확인', payload: { tool: 'claude' } },
  instruction: 'ok라고만 답하세요.',
  agent: null,
  run_token: null,
};

const count = (tool: string): number => calls.filter((c) => c.tool === tool).length;

async function until(what: string, ready: () => boolean): Promise<void> {
  const deadline = Date.now() + 10_000;
  while (!ready()) {
    assert.ok(Date.now() < deadline, `기다렸지만 오지 않음: ${what}`);
    await new Promise((done) => setTimeout(done, 10));
  }
}

/** 설치된 Claude(아무 실행 파일)와 없는 Codex */
const LOCAL_CLAUDE = { claude: process.execPath, codex: '/없는/codex' };

function runner(claudeToken: string | null = null): Runner {
  const own: Record<string, string> = claudeToken === null ? {} : { claude: claudeToken };
  return new Runner(
    new RunnerConfig(url, 'device-token', own, { claude: '/없는/claude' }, '/없는'),
  );
}

/** 찍힌 로그 줄 */
function logLines(): string[] {
  return log.mock.calls.map((c) => String(c.arguments[0]));
}

function respond(req: IncomingMessage, res: ServerResponse): void {
  let raw = '';
  req.on('data', (chunk) => {
    raw += chunk;
  });
  req.on('end', () => {
    const { params } = JSON.parse(raw) as { params: { name: string; arguments: object } };
    calls.push({ tool: params.name, args: params.arguments as Record<string, unknown> });
    const answer = answers[params.name];
    if (answer) answer(res);
    // 긴 폴링 흉내: 바로 답하면 고리가 쉬지 않고 돈다
    else setTimeout(() => result(res, { jobs: [] }), 10);
  });
}

before(async () => {
  server = createServer(respond);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(() => {
  log.mock.restore();
  server.close();
  server.closeAllConnections();
});

beforeEach(() => {
  calls = [];
  answers = {};
  log.mock.resetCalls();
});

describe('할 수 있는 것을 알리고 빌린다', () => {
  test('빌리기 전에 토큰을 묻지 않고, 가진 CLI와 로그인을 next_jobs에 싣는다', async () => {
    const loop = new Runner(new RunnerConfig(url, 'device-token', {}, LOCAL_CLAUDE, '/없는'));
    const running = loop.run();
    await until('일을 물음', () => count('next_jobs') >= 1);
    loop.stop();
    await running;
    const asked = calls.find((c) => c.tool === 'next_jobs')?.args;
    assert.deepEqual(asked?.tools, ['claude']);
    assert.deepEqual(asked?.own_logins, []);
    assert.equal(asked?.wait_seconds, 25);
    assert.equal(asked?.limit, 1, '내 컴퓨터 러너는 하나씩');
    assert.equal(count('ai_login'), 0, '로그인이 있는지는 서버가 본다');
    assert.ok(logLines().some((line) => line.includes('일할 수 있는 AI: claude')));
  });

  test('빈 자리만큼 빌린다: 동시에 3개면 limit 3으로 묻는다', async () => {
    const loop = new Runner(
      new RunnerConfig(
        url,
        'device-token',
        {},
        LOCAL_CLAUDE,
        '/없는',
        null,
        null,
        null,
        null,
        '/work',
        3,
      ),
    );
    const running = loop.run();
    await until('일을 물음', () => count('next_jobs') >= 1);
    loop.stop();
    await running;
    assert.equal(calls.find((c) => c.tool === 'next_jobs')?.args.limit, 3);
    assert.ok(logLines().some((line) => line.includes('동시에 하는 일: 3개까지')));
  });

  test('환경 변수에 토큰이 있으면 이 컴퓨터의 로그인으로 알린다', async () => {
    const loop = new Runner(
      new RunnerConfig(url, 'device-token', { claude: 'env-token' }, LOCAL_CLAUDE, '/없는'),
    );
    const running = loop.run();
    await until('일을 물음', () => count('next_jobs') >= 1);
    loop.stop();
    await running;
    assert.deepEqual(calls.find((c) => c.tool === 'next_jobs')?.args.own_logins, ['claude']);
    assert.equal(logLines().join('\n').includes('env-token'), false, '토큰은 로그에 없다');
  });

  test('빌린 사이 토큰이 사라진 일은 돌려주고, 조금 쉬었다 다시 묻는다', async () => {
    answers.ai_login = noToken;
    answers.next_jobs = (res) => {
      answers.next_jobs = (late) => result(late, { jobs: [] });
      result(res, { jobs: [aiTest] });
    };
    answers.release_job = (res) => result(res, {});
    const loop = runner();
    const running = loop.run();

    await until('일을 돌려줌', () => count('release_job') === 1);
    const released = calls.find((c) => c.tool === 'release_job');
    assert.deepEqual(released?.args, { task_id: 'task-1', reason: NO_TOKEN });
    await new Promise((done) => setTimeout(done, 1_000));
    assert.equal(count('next_jobs'), 1, '돌려준 뒤 5초를 쉰다: 바로 다시 빌리면 되풀이된다');

    loop.stop();
    await running;
    assert.equal(count('release_job'), 1);
  });
});

describe('코드 작업 (코드 러너 칸)', () => {
  const codeJob = {
    task: {
      id: '0190f5a2-0000-7000-8000-00000000c0de',
      kind: 'code',
      title: '고치기',
      payload: {},
    },
    instruction: '버그를 고쳐 주세요',
    agent: { name: '코드 담당', role: '', tool: 'claude' },
    run_token: 'moida_run_x',
  };

  /** 일 하나를 빌려 주고, 결과를 받으면 끝낸다 */
  async function runOnce(config: RunnerConfig): Promise<Record<string, unknown> | undefined> {
    answers.next_jobs = (res) => {
      answers.next_jobs = (late) => setTimeout(() => result(late, { jobs: [] }), 10);
      result(res, { jobs: [codeJob] });
    };
    answers.submit_result = (res) => result(res, { status: 'failed' });
    answers.report_progress = (res) => result(res, { status: 'running', cancelled: false });
    const loop = new Runner(config);
    const running = loop.run();
    await until('결과를 보냄', () => count('submit_result') === 1);
    loop.stop();
    await running;
    return calls.find((c) => c.tool === 'submit_result')?.args;
  }

  test('칸이 아닌 러너: AI를 띄우지 않고 로그인도 묻지 않고 실패로 끝낸다 (돌려주면 끝없이 다시 빌린다)', async () => {
    const sent = await runOnce(new RunnerConfig(url, 'device-token', {}, LOCAL_CLAUDE, '/없는'));
    assert.equal(sent?.task_id, '0190f5a2-0000-7000-8000-00000000c0de');
    assert.equal(sent?.status, 'failed');
    assert.match(String(sent?.error), /코드 러너 칸이 아니라서/);
    assert.equal(count('ai_login'), 0);
    assert.equal(count('release_job'), 0);
  });

  test('칸: 저장소 정보가 틀리면 자리만 만들었다 지우고, AI 없이 이유와 함께 실패로 끝낸다', async () => {
    const work = await mkdtemp(join(tmpdir(), 'runner-work-'));
    try {
      const sent = await runOnce(
        new RunnerConfig(
          url,
          'device-token',
          { claude: 'env-token' },
          LOCAL_CLAUDE,
          '/없는',
          null,
          null,
          '1',
          AgentUser.parse('self'),
          work,
        ),
      );
      assert.equal(sent?.status, 'failed');
      assert.match(String(sent?.error), /저장소 정보가 틀려요: payload.code가 없어요/);
      assert.equal(count('release_job'), 0);
      assert.equal('sandbox' in (calls.find((c) => c.tool === 'next_jobs')?.args ?? {}), false);
      assert.deepEqual(await readdir(work), [], '작업 자리는 남지 않는다');
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });
});

describe('같은 일을 다시 빌린다 (run_id)', () => {
  // AI CLI 자리의 스크립트: 뜬 것과 꺼진 것을 순서대로 적는다. 첫 실행은 꺼질 때까지 일하고 다음 실행은 바로 답한다
  const SCRIPT = (log: string) => `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require('node:fs');
if (process.argv[2] === '--version') { console.log('2.1.302 (Claude Code)'); process.exit(0); }
const note = (line) => appendFileSync(${JSON.stringify(log)}, line + '\\n');
const say = (line) => console.log(JSON.stringify(line));
const nth = readFileSync(${JSON.stringify(log)}, 'utf8').split('\\n').filter((l) => l.endsWith('시작')).length + 1;
note(nth + ' 시작');
process.on('SIGTERM', () => setTimeout(() => { note(nth + ' 꺼짐'); process.exit(143); }, 200));
say({ type: 'system', subtype: 'init', cwd: process.cwd(), model: 'fake', apiKeySource: 'none', tools: [], mcp_servers: [], session_id: 's' + nth });
if (nth === 1) setInterval(() => {}, 1000);
else {
  say({ type: 'result', subtype: 'success', is_error: false, result: '두 번째 실행의 답' });
  process.exit(0);
}
`;
  const lease = (runId: string) => ({ ...aiTest, run_id: runId });

  let dir: string;
  let log_: string;
  let loop: Runner;
  let running: Promise<void>;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'runner-again-'));
    log_ = join(dir, 'log');
    const cli = join(dir, 'claude.cjs');
    await writeFile(log_, '');
    await writeFile(cli, SCRIPT(log_), { mode: 0o755 });
    const none = [null, null, null, null] as const;
    loop = new Runner(
      new RunnerConfig(url, 'device-token', {}, { claude: cli }, '/없는', ...none, dir, 3, dir),
    );
    answers.ai_login = (res) => result(res, { token: 'server-token' });
    answers.submit_result = (res) => result(res, { status: 'done' });
    answers.release_job = (res) => result(res, {});
    answers.next_jobs = (res) => {
      answers.next_jobs = (late) => setTimeout(() => result(late, { jobs: [] }), 10);
      result(res, { jobs: [lease('run-1')] });
    };
    answers.report_progress = (res) => result(res, { status: 'running', cancelled: false });
  });

  const steps = async () => (await readFile(log_, 'utf8')).split('\n').filter(Boolean);
  const seen = async (line: string) => {
    let lines: string[] = [];
    const timer = setInterval(() => void steps().then((l) => (lines = l)), 10);
    await until(line, () => lines.includes(line)).finally(() => clearInterval(timer));
  };
  const finish = async () => {
    loop.stop();
    await running;
    await rm(dir, { recursive: true, force: true });
  };

  test('앞 실행을 끄고 끝난 뒤에 새 실행을 시작한다. 앞 실행은 제출하지도 돌려주지도 않는다', async () => {
    running = loop.run();
    try {
      await seen('1 시작');
      answers.next_jobs = (res) => {
        answers.next_jobs = (late) => setTimeout(() => result(late, { jobs: [] }), 10);
        result(res, { jobs: [lease('run-2')] });
      };
      await until('결과를 보냄', () => count('submit_result') === 1);
      assert.deepEqual(await steps(), ['1 시작', '1 꺼짐', '2 시작']);
      const sent = calls.find((c) => c.tool === 'submit_result')?.args;
      assert.equal(sent?.run_id, 'run-2');
      assert.deepEqual(sent?.result, { text: '두 번째 실행의 답' });
      assert.equal(count('release_job'), 0);
      const reported = calls.filter((c) => c.tool === 'report_progress').map((c) => c.args.run_id);
      assert.ok(reported.length > 0 && reported.every((id) => id === 'run-1' || id === 'run-2'));
    } finally {
      await finish();
    }
    assert.equal(count('submit_result'), 1);
    assert.equal(count('release_job'), 0, '멈출 때도 끝난 일을 돌려주지 않는다');
  });

  test('서버가 이 실행의 몫이 끝났다고 하면(over) 끄고 아무것도 알리지 않는다', async () => {
    answers.report_progress = (res) =>
      result(res, { status: 'running', cancelled: false, lease_until: null, over: true });
    running = loop.run();
    try {
      await seen('1 꺼짐');
      await until('끝을 적음', () => logLines().some((l) => l.includes('다른 실행이 이 일을')));
      assert.equal(count('submit_result'), 0);
      assert.equal(count('release_job'), 0);
    } finally {
      await finish();
    }
  });
});

describe('작업 폴더에서 한 일의 커밋 (work_from · work_to)', () => {
  // AI CLI 자리의 스크립트: 작업 폴더에 커밋 하나를 남기고 답한다
  const SCRIPT = `#!/usr/bin/env node
const { execFileSync } = require('node:child_process');
if (process.argv[2] === '--version') { console.log('2.1.302 (Claude Code)'); process.exit(0); }
const say = (line) => console.log(JSON.stringify(line));
say({ type: 'system', subtype: 'init', cwd: process.cwd(), model: 'fake', apiKeySource: 'none', tools: [], mcp_servers: [], session_id: 's1' });
const who = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false'];
execFileSync('git', [...who, 'commit', '-qm', '고침', '--allow-empty']);
say({ type: 'result', subtype: 'success', is_error: false, result: '고쳤어요' });
`;

  /** 작업 폴더의 일 하나를 시작한다 */
  async function begin(folder: string, dir: string, script = SCRIPT) {
    const cli = join(dir, 'claude.cjs');
    await writeFile(cli, script, { mode: 0o755 });
    const none = [null, null, null, null] as const;
    const bins = { claude: cli };
    const config = new RunnerConfig(url, 'device-token', {}, bins, '/없는', ...none, dir, 1, dir);
    answers.ai_login = (res) => result(res, { token: 'server-token' });
    answers.submit_result = (res) => result(res, { status: 'done' });
    answers.report_progress = (res) => result(res, { status: 'running', cancelled: false });
    answers.next_jobs = (res) => {
      answers.next_jobs = (late) => setTimeout(() => result(late, { jobs: [] }), 10);
      const payload = { ...aiTest.task.payload, chat: { chatId: 'c1', turn: 1, workDir: folder } };
      result(res, { jobs: [{ ...aiTest, run_id: 'run-1', task: { ...aiTest.task, payload } }] });
    };
    const loop = new Runner(
      config.inApp(
        () => true,
        () => {},
      ),
    );
    return { loop, running: loop.run() };
  }

  /** 끝까지: 서버에 알린 처음과 끝 커밋 */
  async function commitsOf(folder: string, dir: string) {
    const { loop, running } = await begin(folder, dir);
    await until('결과를 보냄', () => count('submit_result') === 1);
    loop.stop();
    await running;
    const told = calls.filter((c) => c.tool === 'report_progress' && c.args.work_from);
    const sent = calls.find((c) => c.tool === 'submit_result')?.args;
    assert.equal(sent?.status, 'done', String(sent?.error));
    return { from: told.map((c) => c.args.work_from), to: sent?.work_to };
  }

  const git = (dir: string, ...args: string[]) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@example.com',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
    ).trim();

  test('AI를 띄우기 전의 커밋은 보고에, 끝난 뒤의 커밋은 제출에 한 번 싣는다', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'runner-commits-'));
    try {
      const folder = join(dir, 'app');
      await mkdir(folder);
      git(folder, 'init', '-q', '-b', 'main');
      git(folder, 'commit', '-qm', '처음', '--allow-empty');
      const before = git(folder, 'rev-parse', 'HEAD');
      const told = await commitsOf(folder, dir);
      const after = git(folder, 'rev-parse', 'HEAD');
      assert.notEqual(after, before);
      assert.deepEqual(told, { from: [before], to: after });
      const early = calls.some((c) => c.tool === 'report_progress' && c.args.work_to);
      assert.equal(early, false, '제출하는 실행은 제출에만 싣는다');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  // 승인을 기다리는 사이 사람이 커밋하면 다음 실행의 시작이 앞 실행의 끝과 달라진다: 서버가 그것을 알려면 앞의 끝이 있어야 한다
  for (const how of ['기다리게 됨', '돌려줌'] as const)
    test(`제출하지 않고 끝난 실행(${how})은 끝의 커밋을 마지막 보고에 싣는다`, async () => {
      const dir = await mkdtemp(join(tmpdir(), 'runner-left-'));
      try {
        const folder = join(dir, 'app');
        await mkdir(folder);
        git(folder, 'init', '-q', '-b', 'main');
        git(folder, 'commit', '-qm', '처음', '--allow-empty');
        const before = git(folder, 'rev-parse', 'HEAD');
        const head = () => git(folder, 'rev-parse', 'HEAD');
        const ends =
          "say({ type: 'result', subtype: 'success', is_error: false, result: '고쳤어요' });";
        const { loop, running } = await begin(
          folder,
          dir,
          SCRIPT.replace(ends, 'setInterval(() => {}, 1000);'),
        );
        answers.release_job = (res) => result(res, {});
        answers.report_progress = (res) => {
          const over = how === '기다리게 됨' && head() !== before;
          result(res, { status: 'running', cancelled: false, over });
        };
        await until('AI가 커밋함', () => head() !== before);
        if (how === '돌려줌') loop.stop();
        const left = () => calls.findIndex((c) => c.tool === 'report_progress' && c.args.work_to);
        await until('끝의 커밋을 알림', () => left() >= 0);
        assert.deepEqual(
          [calls[left()]?.args.run_id, calls[left()]?.args.work_to],
          ['run-1', head()],
        );
        assert.equal(count('submit_result'), 0);
        const released = calls.findIndex((c) => c.tool === 'release_job');
        if (how === '돌려줌') assert.ok(released >= 0 && released < left(), '돌려준 뒤에');
        loop.stop();
        await running;
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    });
});

describe('터미널의 세션을 이어서 하기 (run.fork, docs/허브.md 5p-7)', () => {
  // AI CLI 자리의 스크립트: 받은 인자를 남기고, 갈라 여는 파일이 없으면 실제 CLI처럼 시작을 알리지 않고 끝난다
  const SCRIPT = `#!/usr/bin/env node
const fs = require('node:fs');
if (process.argv[2] === '--version') { console.log('2.1.302 (Claude Code)'); process.exit(0); }
const args = process.argv.slice(2);
const from = args.includes('--fork-session') ? args[args.indexOf('--resume') + 1] : null;
const say = (line) => console.log(JSON.stringify(line));
let text = '';
process.stdin.on('data', (d) => (text += d)).on('end', () => {
  fs.appendFileSync(__dirname + '/runs.txt', JSON.stringify({ from, text }) + '\\n');
  if (from && !fs.existsSync(from)) {
    say({ type: 'result', subtype: 'error_during_execution', is_error: true, session_id: 'x', num_turns: 0 });
    process.exit(1);
  }
  say({ type: 'system', subtype: 'init', cwd: process.cwd(), model: 'fake', apiKeySource: 'none', tools: [], mcp_servers: [], session_id: 'new-1' });
  say({ type: 'result', subtype: 'success', is_error: false, result: '이어서 했어요' });
});
`;

  /** 이어받은 대화의 첫 실행 하나. file: 앱이 알려 준 세션 파일 (null이면 찾지 못함) */
  async function once(file: (dir: string) => Promise<string | null>) {
    const dir = await mkdtemp(join(tmpdir(), 'runner-fork-'));
    try {
      const cli = join(dir, 'claude.cjs');
      await writeFile(cli, SCRIPT, { mode: 0o755 });
      const folder = join(dir, 'app');
      await mkdir(folder);
      const asked: string[] = [];
      const none = [null, null, null, null] as const;
      const path = await file(dir);
      const bins = { claude: cli };
      const skills = resolve(__dirname, '../../../skills');
      const config = new RunnerConfig(url, 'device-token', {}, bins, skills, ...none, dir, 1, dir);
      answers.ai_login = (res) => result(res, { token: 'server-token' });
      answers.submit_result = (res) => result(res, { status: 'done' });
      answers.report_progress = (res) => result(res, { status: 'running', cancelled: false });
      answers.next_jobs = (res) => {
        answers.next_jobs = (late) => setTimeout(() => result(late, { jobs: [] }), 10);
        const history = [{ from: 'taken-owner', text: '터미널의 앞말' }];
        const chat = { chatId: 'c1', turn: 1, workDir: folder, history };
        const task = { ...aiTest.task, payload: { ...aiTest.task.payload, chat }, kind: 'general' };
        const run = {
          lineage: 'chat:c1:a',
          keep: true,
          resume: null,
          fork: { cli_session: 's-1' },
        };
        result(res, { jobs: [{ ...aiTest, run_id: 'run-1', run_token: 'run-token', task, run }] });
      };
      const loop = new Runner(
        config.inApp(
          () => true,
          () => {},
          async (session, tool) => {
            asked.push(`${tool} ${session}`);
            return path === null ? [] : [path];
          },
        ),
      );
      const running = loop.run();
      await until('결과를 보냄', () => count('submit_result') === 1);
      loop.stop();
      await running;
      const runs = (await readFile(join(dir, 'runs.txt'), 'utf8')).trim().split('\n');
      const sent = calls.find((c) => c.tool === 'submit_result')?.args;
      const forks = calls.find((c) => c.tool === 'next_jobs')?.args.forks;
      return { asked, sent, forks, path, runs: runs.map((l) => JSON.parse(l)) };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  test('앱이 알려 준 파일을 갈라 열고, 앞 이야기는 지시문에 싣지 않는다', async () => {
    const got = await once(async (dir) => {
      await writeFile(join(dir, 's-1.jsonl'), '{}\n');
      return join(dir, 's-1.jsonl');
    });
    assert.deepEqual(got.forks, ['claude']);
    assert.deepEqual(got.asked, ['claude_code s-1']);
    assert.equal(got.sent?.status, 'done', String(got.sent?.error));
    assert.deepEqual(
      got.runs.map((r) => r.from),
      [got.path],
    );
    assert.match(got.runs[0].text, /터미널에서 하던 일을 이어서/);
    assert.doesNotMatch(got.runs[0].text, /터미널의 앞말/);
  });

  test('열지 못하면 앞 이야기를 읽고 바로 새로 시작한다. 파일을 찾지 못해도 같다', async () => {
    const lost = await once(async (dir) => join(dir, '사라진.jsonl'));
    assert.equal(lost.sent?.status, 'done', String(lost.sent?.error));
    assert.deepEqual(
      lost.runs.map((r) => r.from),
      [lost.path, null],
    );
    assert.match(lost.runs[1].text, /터미널의 앞말/);
  });

  test('앱이 찾지 못한 세션은 처음부터 이야기로 시작한다', async () => {
    const none = await once(async () => null);
    assert.deepEqual(
      none.runs.map((r) => r.from),
      [null],
    );
    assert.match(none.runs[0].text, /터미널의 앞말/);
  });
});

describe('서버에 닿을 때의 실패', () => {
  test('기기 토큰이 틀리면 멈춘다', async () => {
    answers.next_jobs = (res) => status(res, 401);
    await assert.rejects(runner().run(), RunnerHalted);
  });

  test('run 권한이 없으면 멈춘다', async () => {
    answers.next_jobs = (res) => refusal(res, 'forbidden', "'run' 권한이 필요해요");
    await assert.rejects(runner().run(), RunnerHalted);
  });

  test('서버에 닿지 못하면 다시 묻는다', async () => {
    answers.next_jobs = (res) => {
      answers.next_jobs = (late) => setTimeout(() => result(late, { jobs: [] }), 10);
      status(res, 503);
    };
    const loop = runner();
    const running = loop.run();
    await until('다시 물음', () => count('next_jobs') >= 2);
    loop.stop();
    await running;
    assert.ok(logLines().some((line) => line.includes('다시 시도해요')));
  });
});
