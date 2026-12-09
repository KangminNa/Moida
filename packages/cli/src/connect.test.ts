import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, beforeEach, describe, test } from 'node:test';
import { McpServerState } from './ai-tool';
import { ClaudeCode } from './claude-code';
import { Codex } from './codex';
import { ConnectCommand } from './connect.command';
import { DeviceLogin } from './device-login';
import { MoidaSite, type SiteAddress } from './moida-site';
import { NewsSetup } from './news-setup';
import { Shell, ShellResult } from './shell';
import { SkillMarker, SkillPackage } from './skill';
import { StatusCommand } from './status.command';
import { CliError, Terminal } from './terminal';

// moida connect · status. 블로그는 작은 HTTP 서버로, claude · codex 명령은 가짜 Shell로 바꿔서 순서 전체를 돌린다.

/** 가짜 claude: 등록된 서버 하나를 기억하고, 받은 명령을 남긴다 */
class FakeClaude extends Shell {
  readonly calls: string[] = [];
  installed = true;
  /** false면 PATH의 claude만 없다 (경로로 부르면 된다: 데스크톱 앱에 든 것) */
  onPath = true;
  registered: { url: string; status: string } | null = null;
  loginWorks = true;

  override async run(command: string, args: readonly string[]): Promise<ShellResult> {
    this.calls.push([command, ...args].join(' '));
    if (!this.installed || (command === 'claude' && !this.onPath))
      return new ShellResult(127, '', 'spawn claude ENOENT');
    const line = [command.endsWith('/claude') ? 'claude' : command, ...args].join(' ');
    if (line === 'claude --version') return new ShellResult(0, '2.1.300 (Claude Code)\n', '');
    if (line === 'claude mcp get moida')
      return this.registered
        ? new ShellResult(
            0,
            `moida:\n  Scope: User config (available in all your projects)\n  Status: ${this.registered.status}\n  Type: http\n  URL: ${this.registered.url}\n`,
            '',
          )
        : new ShellResult(1, '', 'No MCP server found with name: moida');
    if (line === 'codex --version') return new ShellResult(0, 'codex-cli 0.142.5\n', '');
    if (line === 'codex mcp list')
      return new ShellResult(
        0,
        `Name     Url                              Status   Auth\n${this.registered ? `moida    ${this.registered.url}    enabled  ${this.registered.status}\n` : ''}`,
        '',
      );
    if (args[1] === 'add') {
      this.registered = { url: String(args.at(-1)), status: '! Needs authentication' };
      return new ShellResult(0, 'Added HTTP MCP server moida', '');
    }
    if (args[1] === 'remove') {
      this.registered = null;
      return new ShellResult(0, 'Removed', '');
    }
    return new ShellResult(1, '', `unknown: ${line}`);
  }

  override async interact(command: string, args: readonly string[]): Promise<number> {
    this.calls.push([command, ...args].join(' '));
    if (!this.loginWorks || !this.registered) return 1;
    this.registered.status = '✓ Connected';
    return 0;
  }
}

/** 화면 대신 줄을 모으고, 물으면 정해 둔 답을 한다 */
class FakeTerminal extends Terminal {
  readonly lines: string[] = [];
  readonly questions: string[] = [];
  /** false면 사람이 입력할 수 없는 곳 (다른 프로그램 안에서 돌릴 때) */
  tty = true;

  override get interactive(): boolean {
    return this.tty;
  }

  constructor(private readonly answer = false) {
    super(false);
  }

  override say(line = ''): void {
    this.lines.push(line);
  }

  override async confirm(question: string): Promise<boolean> {
    this.questions.push(question);
    return this.answer;
  }
}

let blog: Server;
let origin: string;
/** 블로그가 돌려줄 안내 문서 (null이면 사이트 주소를 정하기 전처럼 422) */
let resource: object | null;
let home: string;
let shell: FakeClaude;
const skill = new SkillPackage(
  'moida-team',
  new Map([
    ['SKILL.md', '---\nname: moida-team\n---\n맡긴다\n'],
    ['scripts/before-send.mjs', 'node {{SKILL_DIR}}/scripts/before-send.mjs\n'],
    ['references/tools.md', '스크립트: {{SKILL_DIR}}/scripts\n'],
  ]),
);

const claude = () => new ClaudeCode(shell, {}, home);
const skillDir = () => join(home, '.claude', 'skills', 'moida-team');
const connect = (terminal = new FakeTerminal()) =>
  new ConnectCommand(terminal, claude(), [skill]).run(origin);

before(async () => {
  blog = createServer((req, res) => {
    if (req.url !== '/.well-known/oauth-protected-resource/mcp') {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(resource ? 200 : 422, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify(
        resource ?? {
          code: 'rule_violation',
          message: '사이트 주소부터 정해 주세요 (관리 화면의 블로그 정보)',
        },
      ),
    );
  });
  await new Promise<void>((done) => blog.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(blog.address() as AddressInfo).port}`;
});
after(() => blog.close());
afterEach(() => rmSync(home, { recursive: true, force: true }));
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'moida-cli-'));
  shell = new FakeClaude();
  resource = { resource: 'https://blog.example.com/mcp', resource_name: 'Moida' };
});

describe('함께 든 스킬', () => {
  test('러너 전용 스킬은 사람의 AI 도구에 넣지 않는다', () => {
    const names = SkillPackage.bundled().map((skill) => skill.name);
    assert.ok(names.includes('moida-team'));
    assert.equal(names.includes('moida-save'), false, '세션 저장 스킬은 없앴다 (2026-12-09)');
    assert.equal(names.includes('moida-code'), false);
  });
});

describe('블로그 주소', () => {
  test('https와 이 컴퓨터 안의 주소만. 앞에 https://가 없으면 붙인다', () => {
    assert.equal(MoidaSite.parse('blog.example.com').origin, 'https://blog.example.com');
    assert.equal(MoidaSite.parse('http://localhost:3000/').origin, 'http://localhost:3000');
    assert.throws(() => MoidaSite.parse('http://192.168.0.10:3000'), /https 주소만/);
    assert.throws(() => MoidaSite.parse('ftp://x'), /https:\/\/로 시작/);
    assert.throws(() => MoidaSite.parse('http://'), /주소 모양이 아니에요/);
  });

  test('MCP 주소는 블로그가 알려 준 사이트 주소 기준. Moida가 아니거나 사이트 주소 전이면 그 이유', async () => {
    const at = await MoidaSite.parse(origin).address();
    assert.deepEqual(
      [at.site, at.mcp],
      ['https://blog.example.com', 'https://blog.example.com/mcp'],
    );
    resource = null;
    await assert.rejects(MoidaSite.parse(origin).address(), /사이트 주소부터 정해 주세요/);
    resource = { resource: 'https://other.example/api', resource_name: 'Other' };
    await assert.rejects(MoidaSite.parse(origin).address(), /Moida 블로그가 아니에요/);
    await assert.rejects(MoidaSite.parse('http://127.0.0.1:9').address(), /블로그에 닿지 않아요/);
  });
});

describe('moida connect', () => {
  test('처음: 스킬과 표시를 넣고, 모든 프로젝트용으로 등록하고, 로그인한 뒤 연결을 확인한다', async () => {
    const terminal = new FakeTerminal();
    await connect(terminal);
    // Claude Code용: 묻지 않을 도구를 머리말에, {{SKILL_DIR}}은 실제 폴더로 (md만, 스크립트는 그대로)
    assert.equal(
      readFileSync(join(skillDir(), 'SKILL.md'), 'utf8'),
      `---\nname: moida-team\nallowed-tools: mcp__moida__ask_agent, mcp__moida__agent_updates, Bash(node \${CLAUDE_SKILL_DIR}/scripts/*)\n---\n맡긴다\n`,
    );
    assert.equal(
      readFileSync(join(skillDir(), 'references/tools.md'), 'utf8'),
      `스크립트: ${skillDir()}/scripts\n`,
    );
    assert.equal(
      readFileSync(join(skillDir(), 'scripts/before-send.mjs'), 'utf8'),
      'node {{SKILL_DIR}}/scripts/before-send.mjs\n',
    );
    assert.deepEqual(JSON.parse(readFileSync(join(skillDir(), SkillMarker.FILE), 'utf8')), {
      version: skill.version,
      site: 'https://blog.example.com',
      mcp: 'https://blog.example.com/mcp',
      tool: 'claude-code',
    });
    assert.ok(
      shell.calls.includes(
        'claude mcp add --transport http --scope user moida https://blog.example.com/mcp',
      ),
    );
    assert.ok(shell.calls.includes('claude mcp login moida'));
    assert.equal(terminal.lines.at(-1), '✓ 연결됨');
    assert.ok(terminal.lines.includes(`사이트 주소 기준으로 연결해요: https://blog.example.com`));
  });

  test('다시 부르면 된 단계는 건너뛴다 (등록·로그인 없이 연결 확인만)', async () => {
    await connect();
    shell.calls.length = 0;
    const terminal = new FakeTerminal();
    await connect(terminal);
    assert.deepEqual(shell.calls, [
      'claude --version',
      'claude mcp get moida',
      'claude mcp get moida',
    ]);
    assert.ok(terminal.lines.includes('✓ 스킬 moida-team · 이미 최신'));
  });

  test('등록은 됐는데 로그인 전이면 로그인만 다시 한다', async () => {
    shell.registered = { url: 'https://blog.example.com/mcp', status: '! Needs authentication' };
    await connect();
    assert.equal(shell.calls.filter((c) => c.includes('mcp add')).length, 0);
    assert.ok(shell.calls.includes('claude mcp login moida'));
  });

  test('다른 블로그에 연결돼 있으면 묻고, 아니라고 하면 그대로 둔다. 예라고 하면 바꾼다', async () => {
    shell.registered = { url: 'https://friend.example/mcp', status: '✓ Connected' };
    const no = new FakeTerminal(false);
    await assert.rejects(connect(no), /연결을 바꾸지 않았어요/);
    assert.match(no.questions[0] ?? '', /다른 블로그\(https:\/\/friend\.example\/mcp\)/);
    assert.equal(shell.registered?.url, 'https://friend.example/mcp');
    await connect(new FakeTerminal(true));
    assert.equal(shell.registered?.url, 'https://blog.example.com/mcp');
    assert.ok(shell.calls.includes('claude mcp remove moida --scope user'));
  });

  test('이 명령이 넣지 않은 같은 이름의 스킬 폴더는 묻고, 아니라고 하면 건드리지 않는다', async () => {
    mkdirSync(skillDir(), { recursive: true });
    writeFileSync(join(skillDir(), 'SKILL.md'), '내가 만든 스킬');
    const no = new FakeTerminal(false);
    await assert.rejects(connect(no), /스킬 moida-team을 넣지 않았어요/);
    assert.equal(readFileSync(join(skillDir(), 'SKILL.md'), 'utf8'), '내가 만든 스킬');
    assert.equal(shell.calls.filter((c) => c.includes('mcp add')).length, 0);
  });

  test('claude 명령이 없거나, 로그인을 마치지 못하거나, 연결이 확인되지 않으면 이유와 다음 할 일', async () => {
    shell.installed = false;
    await assert.rejects(
      connect(),
      /Claude Code 명령\(claude\)을 찾을 수 없어요\. 설치: npm install/,
    );
    shell = new FakeClaude();
    shell.loginWorks = false;
    await assert.rejects(
      connect(),
      /로그인을 마치지 못했어요\. 터미널에서 claude mcp login moida, 또는 Claude Code에서 \/mcp/,
    );
    const err = await connect().catch((e: unknown) => e);
    assert.ok(err instanceof CliError);
  });
});

describe('moida connect · 이제 없는 스킬과 moida-team', () => {
  test('이 명령이 넣었지만 이제 함께 들지 않는 스킬은 검토자 파일과 함께 지운다. 사용자의 스킬은 그대로', async () => {
    const skills = join(home, '.claude', 'skills');
    const old = join(skills, 'moida-review');
    const reviewer = join(home, '.claude', 'agents', 'old-reviewer.md');
    mkdirSync(old, { recursive: true });
    mkdirSync(join(home, '.claude', 'agents'), { recursive: true });
    writeFileSync(join(old, 'SKILL.md'), '옛 스킬');
    writeFileSync(reviewer, '옛 검토자');
    // 옛 판의 표시: 넣은 검토자 파일을 agents에 적어 두었다
    const marker = { version: 'v', site: 'https://b', tool: 'claude-code', agents: [reviewer] };
    writeFileSync(join(old, SkillMarker.FILE), JSON.stringify(marker));
    const mine = join(skills, 'my-skill');
    mkdirSync(mine, { recursive: true });
    writeFileSync(join(mine, 'SKILL.md'), '내 스킬');
    const terminal = new FakeTerminal();
    await connect(terminal);
    assert.equal(existsSync(old), false);
    assert.equal(existsSync(reviewer), false);
    assert.equal(readFileSync(join(mine, 'SKILL.md'), 'utf8'), '내 스킬');
    assert.ok(terminal.lines.includes('✓ 이제 쓰지 않는 스킬 moida-review 지움'));
  });

  test('옛 이름으로 넣은 스킬(cairn-*, 표시 .cairn.json)은 이 명령이 넣은 것으로 보고 지운다 (2026-11-28 이름 cairn → moida)', async () => {
    const old = join(home, '.claude', 'skills', 'cairn-save');
    mkdirSync(old, { recursive: true });
    writeFileSync(join(old, 'SKILL.md'), '옛 이름의 스킬');
    const marker = new SkillMarker('v', 'https://b', 'https://b/mcp', 'claude-code');
    writeFileSync(join(old, '.cairn.json'), JSON.stringify(marker));
    const terminal = new FakeTerminal();
    await connect(terminal);
    assert.equal(existsSync(old), false);
    assert.ok(terminal.lines.includes('✓ 이제 쓰지 않는 스킬 cairn-save 지움'));
  });

  test('moida-team은 함께 들고, Claude Code에서는 맡기기 · 소식 도구와 검사 스크립트를 묻지 않는다', () => {
    const bundled = SkillPackage.bundled();
    const team = bundled.find((s) => s.name === 'moida-team');
    assert.ok(team);
    assert.equal(
      bundled.some((s) => s.name === 'moida-review'),
      false,
    );
    const dir = join(home, '.claude', 'skills', 'moida-team');
    const rendered = claude().renderSkill(team.files.get('SKILL.md') ?? '', dir);
    const head = rendered.split('\n---\n')[0] ?? '';
    assert.ok(
      head.endsWith(
        `allowed-tools: mcp__moida__ask_agent, mcp__moida__agent_updates, Bash(node \${CLAUDE_SKILL_DIR}/scripts/*)`,
      ),
      head,
    );
    assert.ok(rendered.includes(`node ${dir}/scripts/before-send.mjs`));
    assert.equal(rendered.includes('agent_reply'), false);
  });
});

describe('moida connect · 소식 단계 (Claude Code)', () => {
  /** 소식 단계를 부른 값만 남긴다 (단계 자체는 news-setup.test.ts) */
  class FakeNews extends NewsSetup {
    readonly runs: [string, boolean][] = [];
    override async run(at: SiteAddress, withDevice: boolean): Promise<void> {
      this.runs.push([at.site, withDevice]);
    }
  }
  const fakeNews = (terminal: FakeTerminal) =>
    new FakeNews(terminal, join(home, 'settings.json'), new DeviceLogin(terminal, shell));

  test('연결을 확인한 뒤 소식 기기 · 훅 · 상태 줄을 건다. 사람이 없으면 기기 없이', async () => {
    const terminal = new FakeTerminal();
    const news = fakeNews(terminal);
    await new ConnectCommand(terminal, claude(), [skill], [news]).run(origin);
    assert.deepEqual(news.runs, [['https://blog.example.com', true]]);

    shell = new FakeClaude();
    const pipe = new FakeTerminal();
    pipe.tty = false;
    const quiet = fakeNews(pipe);
    await new ConnectCommand(pipe, claude(), [skill], [quiet]).run(origin);
    assert.deepEqual(quiet.runs, [['https://blog.example.com', false]]);
  });

  test('Codex에는 훅을 걸 설정 파일이 없다', () => {
    assert.equal(new Codex(shell, {}, home).settingsFile, null);
    assert.equal(claude().settingsFile, join(home, '.claude', 'settings.json'));
  });
});

describe('moida connect · 명령 찾기와 터미널이 아닐 때', () => {
  /** 데스크톱 앱에 든 claude 자리 (버전 폴더 / 해시 폴더) */
  const desktopClaude = (version: string) => {
    const dir = join(
      home,
      'Library',
      'Application Support',
      'Claude',
      'claude-code',
      version,
      'abc',
      'claude.app',
      'Contents',
      'MacOS',
    );
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'claude'), '');
    return join(dir, 'claude');
  };

  test('PATH에 claude가 없으면 데스크톱 앱에 든 것을 새 버전부터 찾아 쓰고, 그렇다고 알린다', async () => {
    desktopClaude('2.1.9');
    const newest = desktopClaude('2.1.295');
    shell.onPath = false;
    const terminal = new FakeTerminal();
    await connect(terminal);
    assert.ok(terminal.lines.includes(`  PATH에 claude가 없어 이것을 써요: ${newest}`));
    assert.ok(
      shell.calls.includes(
        `${newest} mcp add --transport http --scope user moida https://blog.example.com/mcp`,
      ),
    );
    assert.ok(shell.calls.includes(`${newest} mcp login moida`));
    assert.equal(shell.registered?.status, '✓ Connected');
  });

  test('입력할 수 없는 곳에서는 로그인을 하지 않고, 터미널에서 실행할 명령을 알려 준다 (실패로 끝내지 않음)', async () => {
    const app = desktopClaude('2.1.295');
    shell.onPath = false;
    const terminal = new FakeTerminal();
    terminal.tty = false;
    await connect(terminal);
    assert.ok(!shell.calls.some((c) => c.includes('mcp login')));
    assert.equal(shell.registered?.status, '! Needs authentication');
    assert.ok(terminal.lines.includes(`  "${app}" mcp login moida`));
    assert.ok(terminal.lines.some((l) => l.startsWith('남은 일 하나: 로그인')));
  });
});

describe('moida connect --tool codex', () => {
  const codex = () => new Codex(shell, {}, home);

  test('스킬은 ~/.agents/skills에. codex mcp add · login, 연결은 Codex 안에서 확인하라고 안내', async () => {
    const terminal = new FakeTerminal();
    await new ConnectCommand(terminal, codex(), [skill]).run(origin);
    const dir = join(home, '.agents', 'skills', 'moida-team');
    assert.equal(
      readFileSync(join(dir, 'SKILL.md'), 'utf8'),
      '---\nname: moida-team\n---\n맡긴다\n',
      '머리말은 표준 그대로',
    );
    assert.equal(JSON.parse(readFileSync(join(dir, SkillMarker.FILE), 'utf8')).tool, 'codex');
    assert.ok(shell.calls.includes('codex mcp add moida --url https://blog.example.com/mcp'));
    assert.ok(shell.calls.includes('codex mcp login moida'));
    assert.match(terminal.lines.join('\n'), /Codex에서 \/mcp로 moida이 연결됐는지/);
  });

  test('codex mcp list에서 moida 줄의 주소를 읽어, 같은 블로그면 다시 등록하지 않는다', async () => {
    shell.registered = { url: 'https://blog.example.com/mcp', status: 'OAuth' };
    const state = await codex().server();
    assert.equal(state?.url, 'https://blog.example.com/mcp');
    await new ConnectCommand(new FakeTerminal(), codex(), [skill]).run(origin);
    assert.equal(shell.calls.filter((c) => c.includes('mcp add')).length, 0);
  });
});

describe('moida status · 상태 읽기', () => {
  test('넣은 스킬의 버전과 올릴 곳, 새 버전, 등록된 서버의 상태', async () => {
    await connect();
    const terminal = new FakeTerminal();
    const newer = new SkillPackage('moida-team', new Map([['SKILL.md', '바뀐 스킬']]));
    await new StatusCommand(terminal, claude(), [newer]).run();
    assert.deepEqual(terminal.lines, [
      'Claude Code',
      `  스킬 moida-team: ${skill.version} · 올릴 곳 https://blog.example.com · 새 버전 ${newer.version} (moida connect로 바꾸기)`,
      '  MCP 서버 moida: https://blog.example.com/mcp · ✓ Connected',
    ]);
  });

  test('연결 상태 글: Connected만 연결됨으로 본다', () => {
    assert.equal(new McpServerState(null, '✓ Connected').connected, true);
    assert.equal(new McpServerState(null, '! Needs authentication').connected, false);
    assert.equal(new McpServerState(null, '✗ Failed to connect').connected, false);
  });

  test('함께 든 스킬: 저장소의 moida-team을 찾고, 내용이 같으면 버전도 같다', () => {
    const team = SkillPackage.bundled().find((s) => s.name === 'moida-team');
    for (const file of ['SKILL.md', 'scripts/before-send.mjs', 'scripts/secrets.mjs'])
      assert.ok(team?.files.has(file), file);
    // 원본은 어느 도구에서나 읽히는 표준 머리말만: 도구 전용 줄은 설치할 때 붙인다
    assert.doesNotMatch(team?.files.get('SKILL.md') ?? '', /allowed-tools/);
    assert.equal(team?.version, new SkillPackage('moida-team', team?.files ?? new Map()).version);
  });
});
