import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, beforeEach, test } from 'node:test';
import { DeviceCredential, DeviceKind, DeviceLogin } from './device-login';
import { MoidaHome } from './moida-home';
import type { SiteAddress } from './moida-site';
import { RunnerCommand } from './runner.command';
import { RunnerLaunch, RunnerService } from './runner-service';
import { Shell, ShellResult } from './shell';
import { CliError, Terminal } from './terminal';

// moida connect --runner · moida runner start | stop · status 줄. 블로그는 작은 HTTP 서버, 승인은 가짜 DeviceLogin,
// systemctl · launchctl은 가짜 Shell로 바꿔 받은 명령과 쓴 파일을 본다.

class FakeTerminal extends Terminal {
  readonly lines: string[] = [];
  tty = true;
  constructor(private readonly answer = false) {
    super(false);
  }
  override get interactive(): boolean {
    return this.tty;
  }
  override say(line = ''): void {
    this.lines.push(line);
  }
  override async confirm(): Promise<boolean> {
    return this.answer;
  }
}

class FakeShell extends Shell {
  readonly calls: string[] = [];
  active = false;
  override async run(command: string, args: readonly string[]): Promise<ShellResult> {
    const line = [command, ...args].join(' ');
    this.calls.push(line);
    if (line.includes('is-active')) return new ShellResult(this.active ? 0 : 3, '', '');
    if (line.startsWith('launchctl print'))
      return new ShellResult(this.active ? 0 : 113, this.active ? 'state = running\n' : '', '');
    if (line.endsWith('--version')) return new ShellResult(127, '', 'ENOENT');
    return new ShellResult(0, '', '');
  }
}

class FakeLogin extends DeviceLogin {
  readonly asked: { device: string; kind: DeviceKind }[] = [];
  override async run(at: SiteAddress, device: string, kind: DeviceKind) {
    this.asked.push({ device, kind });
    return new DeviceCredential(
      at.site,
      at.mcp,
      '',
      'client',
      device,
      'moida_dt_secret',
      '',
      new Date(),
    );
  }
}

let blog: Server;
let origin: string;
let dir: string;
let runnerDir: string;
let shell: FakeShell;

before(async () => {
  blog = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ resource: `${origin}/mcp`, resource_name: 'Moida' }));
  });
  await new Promise<void>((done) => blog.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(blog.address() as AddressInfo).port}`;
});
after(() => blog.close());
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'moida-runner-'));
  runnerDir = join(dir, 'apps/runner');
  mkdirSync(join(runnerDir, 'src'), { recursive: true });
  writeFileSync(join(runnerDir, 'src/main.ts'), '');
  shell = new FakeShell();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function command(
  terminal: FakeTerminal,
  login: DeviceLogin,
  platform: NodeJS.Platform = 'linux',
): RunnerCommand {
  return new RunnerCommand(
    terminal,
    login,
    new MoidaHome(join(dir, '.moida')),
    RunnerLaunch.fromRepo(runnerDir, '/usr/local/bin:/usr/bin'),
    RunnerService.of(shell, dir, platform),
    [],
  );
}

test('연결: 러너 기기를 승인받아 runner.env(0600)에 두고, systemd 사용자 서비스를 켠다. 다시 부르면 승인을 건너뛴다', async () => {
  const t = new FakeTerminal();
  const login = new FakeLogin(t, shell);
  await command(t, login).connect(origin);
  assert.equal(login.asked.length, 1);
  assert.equal(login.asked[0]?.kind, DeviceKind.RUNNER);
  const envFile = join(dir, '.moida/runner.env');
  const env = readFileSync(envFile, 'utf8');
  assert.match(env, new RegExp(`MOIDA_RUNNER_URL=${origin}\n`));
  assert.match(env, /MOIDA_RUNNER_TOKEN=moida_dt_secret\n/);
  assert.equal(statSync(envFile).mode & 0o777, 0o600);
  assert.ok(!t.lines.join('\n').includes('moida_dt_secret'), '토큰은 화면에 찍지 않는다');

  const unit = readFileSync(join(dir, '.config/systemd/user/moida-runner.service'), 'utf8');
  assert.match(unit, new RegExp(`WorkingDirectory=${runnerDir}`));
  assert.match(unit, /Environment=PATH=\/usr\/local\/bin:\/usr\/bin/);
  assert.match(unit, /-r @swc-node\/register src\/main.ts/);
  assert.deepEqual(shell.calls.slice(-3), [
    'systemctl --user daemon-reload',
    'systemctl --user enable moida-runner.service',
    'systemctl --user restart moida-runner.service',
  ]);

  await command(t, login).connect(origin);
  assert.equal(login.asked.length, 1, '같은 블로그면 다시 승인하지 않는다');
});

test('사람이 없는 터미널은 승인하지 않고, 다른 블로그의 러너는 물어서 바꾼다', async () => {
  const quiet = new FakeTerminal();
  quiet.tty = false;
  await assert.rejects(command(quiet, new FakeLogin(quiet, shell)).connect(origin), CliError);

  new MoidaHome(join(dir, '.moida')).saveRunnerEnv(
    { MOIDA_RUNNER_URL: 'https://other.example', MOIDA_RUNNER_TOKEN: 'x' },
    'test',
  );
  const no = new FakeTerminal(false);
  await assert.rejects(command(no, new FakeLogin(no, shell)).connect(origin), /바꾸지 않았어요/);
  const yes = new FakeTerminal(true);
  const login = new FakeLogin(yes, shell);
  await command(yes, login).connect(origin);
  assert.equal(login.asked.length, 1);
});

test('끄기 · 상태: systemd는 disable --now, Mac은 bootout 뒤 plist를 지운다. 연결이 없으면 켜지 않는다', async () => {
  const t = new FakeTerminal();
  await assert.rejects(command(t, new FakeLogin(t, shell)).start(), /연결한 러너가 없어요/);
  assert.deepEqual(await command(t, new FakeLogin(t, shell)).lines(), [
    '러너: 연결 안 됨 (moida connect <블로그 주소> --runner)',
  ]);

  await command(t, new FakeLogin(t, shell)).connect(origin);
  await command(t, new FakeLogin(t, shell)).stop();
  assert.equal(shell.calls.at(-1), 'systemctl --user disable --now moida-runner.service');
  shell.active = true;
  const [line] = await command(t, new FakeLogin(t, shell)).lines();
  assert.equal(line, `러너: ${origin} · 돌고 있음`);

  const mac = command(t, new FakeLogin(t, shell), 'darwin');
  await mac.start();
  const plist = join(dir, 'Library/LaunchAgents/kr.moida.runner.plist');
  assert.match(readFileSync(plist, 'utf8'), /<key>RunAtLoad<\/key><true\/>/);
  assert.match(
    shell.calls.at(-1) ?? '',
    /^launchctl bootstrap gui\/\d+ .*kr\.moida\.runner\.plist$/,
  );
  await mac.stop();
  assert.throws(() => statSync(plist));

  assert.equal(RunnerService.of(shell, dir, 'win32'), null);
});
