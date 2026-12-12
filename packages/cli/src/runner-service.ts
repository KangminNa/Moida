import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Shell } from './shell';
import { CliError } from './terminal';

/** 러너를 띄우는 명령: 어느 폴더에서 무엇을 (저장소의 apps/runner, npm 배포 전) */
export class RunnerLaunch {
  constructor(
    readonly cwd: string,
    readonly program: string,
    readonly args: readonly string[],
    /** 서비스가 claude · codex를 찾을 PATH (connect한 셸의 것) */
    readonly path: string,
  ) {}

  /** 저장소의 러너: node --env-file-if-exists=.env -r @swc-node/register src/main.ts */
  static fromRepo(runnerDir: string, path = process.env.PATH ?? ''): RunnerLaunch {
    return new RunnerLaunch(
      runnerDir,
      process.execPath,
      ['--env-file-if-exists=.env', '-r', '@swc-node/register', 'src/main.ts'],
      path,
    );
  }
}

// 컴퓨터를 켤 때 러너가 함께 뜨게 하는 자리 (moida connect --runner · moida runner start · stop, 2026-12-12).
// Linux는 systemd 사용자 서비스, Mac은 launchd 사용자 에이전트. 다른 곳(Windows)은 자리가 없어 손으로 띄운다.
// 켜기는 늘 파일을 새로 쓰고 다시 켠다 (러너 폴더 · PATH가 바뀌어도 맞게). 끄기는 다음 부팅에도 뜨지 않게 한다.
export abstract class RunnerService {
  static readonly NAME = 'moida-runner';

  constructor(
    protected readonly shell: Shell,
    protected readonly home: string,
  ) {}

  /** 이 컴퓨터의 자리. 없으면 null */
  static of(shell: Shell, home: string, platform = process.platform): RunnerService | null {
    if (platform === 'linux') return new SystemdRunner(shell, home);
    if (platform === 'darwin') return new LaunchdRunner(shell, home);
    return null;
  }

  abstract readonly file: string;
  /** 로그를 보는 길 (사람에게 보이는 말) */
  abstract readonly logs: string;
  protected abstract unit(launch: RunnerLaunch): string;
  protected abstract enable(): Promise<void>;
  protected abstract disable(): Promise<void>;
  /** 돌고 있나 */
  abstract running(): Promise<boolean>;

  async start(launch: RunnerLaunch): Promise<void> {
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, this.unit(launch));
    await this.enable();
  }

  async stop(): Promise<void> {
    await this.disable();
  }

  protected async must(command: string, args: readonly string[]): Promise<void> {
    const result = await this.shell.run(command, args);
    if (!result.ok)
      throw new CliError(`${[command, ...args].join(' ')} 실패: ${result.output || result.code}`);
  }
}

/** Linux: ~/.config/systemd/user/moida-runner.service */
class SystemdRunner extends RunnerService {
  private readonly service = `${RunnerService.NAME}.service`;
  readonly logs = `journalctl --user -u ${RunnerService.NAME} -f`;

  get file(): string {
    return join(this.home, '.config/systemd/user', this.service);
  }

  protected unit(launch: RunnerLaunch): string {
    const quote = (text: string) => (/[\s"\\]/.test(text) ? JSON.stringify(text) : text);
    return [
      '[Unit]',
      'Description=Moida 러너',
      'After=network-online.target',
      '',
      '[Service]',
      `WorkingDirectory=${launch.cwd}`,
      `Environment=${quote(`PATH=${launch.path}`)}`,
      `ExecStart=${[launch.program, ...launch.args].map(quote).join(' ')}`,
      'Restart=on-failure',
      'RestartSec=10',
      '',
      '[Install]',
      'WantedBy=default.target',
      '',
    ].join('\n');
  }

  protected async enable(): Promise<void> {
    await this.must('systemctl', ['--user', 'daemon-reload']);
    await this.must('systemctl', ['--user', 'enable', this.service]);
    await this.must('systemctl', ['--user', 'restart', this.service]);
  }

  protected async disable(): Promise<void> {
    await this.must('systemctl', ['--user', 'disable', '--now', this.service]);
  }

  async running(): Promise<boolean> {
    return (await this.shell.run('systemctl', ['--user', 'is-active', this.service])).ok;
  }
}

/** Mac: ~/Library/LaunchAgents/kr.moida.runner.plist. 끄면 파일도 지운다 (다음 로그인에 뜨지 않게) */
class LaunchdRunner extends RunnerService {
  private static readonly LABEL = 'kr.moida.runner';

  get file(): string {
    return join(this.home, 'Library/LaunchAgents', `${LaunchdRunner.LABEL}.plist`);
  }

  get logs(): string {
    return `tail -f ${join(this.home, '.moida', 'runner.log')}`;
  }

  private get domain(): string {
    return `gui/${process.getuid?.() ?? 501}`;
  }

  protected unit(launch: RunnerLaunch): string {
    const xml = (text: string) =>
      text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const str = (text: string) => `<string>${xml(text)}</string>`;
    const log = join(this.home, '.moida', 'runner.log');
    return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${str(LaunchdRunner.LABEL)}
  <key>ProgramArguments</key>
  <array>${[launch.program, ...launch.args].map(str).join('')}</array>
  <key>WorkingDirectory</key>${str(launch.cwd)}
  <key>EnvironmentVariables</key>
  <dict><key>PATH</key>${str(launch.path)}</dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>
  <key>StandardOutPath</key>${str(log)}
  <key>StandardErrorPath</key>${str(log)}
</dict>
</plist>
`;
  }

  protected async enable(): Promise<void> {
    // 이미 올라가 있으면 내렸다가 새 파일로 다시 올린다 (없으면 실패하므로 결과를 보지 않는다)
    await this.shell.run('launchctl', ['bootout', `${this.domain}/${LaunchdRunner.LABEL}`]);
    await this.must('launchctl', ['bootstrap', this.domain, this.file]);
  }

  protected async disable(): Promise<void> {
    await this.shell.run('launchctl', ['bootout', `${this.domain}/${LaunchdRunner.LABEL}`]);
    rmSync(this.file, { force: true });
  }

  async running(): Promise<boolean> {
    const result = await this.shell.run('launchctl', [
      'print',
      `${this.domain}/${LaunchdRunner.LABEL}`,
    ]);
    return result.ok && /state = running/.test(result.stdout);
  }
}
