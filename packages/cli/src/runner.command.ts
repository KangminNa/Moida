import { existsSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import type { AiTool } from './ai-tool';
import { DeviceKind, type DeviceLogin } from './device-login';
import type { MoidaHome } from './moida-home';
import { MoidaSite } from './moida-site';
import type { RunnerLaunch, RunnerService } from './runner-service';
import { CliError, type Terminal } from './terminal';

// 내 컴퓨터 러너 (2026-12-12): moida connect <블로그> --runner · moida runner start | stop.
// connect: 블로그 확인 → 러너 파일 확인 → AI CLI 확인(없으면 알리기만) → 브라우저로 러너 기기 승인(이미 같은 블로그면 건너뜀)
// → ~/.moida/runner.env → 컴퓨터를 켤 때 함께 뜨게(RunnerService). 토큰은 화면에 찍지 않는다.
// 승인은 블로그의 OAuth(scope=runner): 받는 것은 일 빌리기(run)만 가진 만료 없는 기기 토큰이다. 끊기는 콘솔 기기 화면에서
export class RunnerCommand {
  static readonly URL = 'MOIDA_RUNNER_URL';
  static readonly TOKEN = 'MOIDA_RUNNER_TOKEN';

  constructor(
    private readonly terminal: Terminal,
    private readonly login: DeviceLogin,
    private readonly home: MoidaHome,
    private readonly launch: RunnerLaunch,
    /** 자동 시작 자리. 없는 컴퓨터(Windows)면 null */
    private readonly service: RunnerService | null,
    /** 러너가 일할 AI CLI (claude · codex) */
    private readonly tools: readonly AiTool[] = [],
  ) {}

  async connect(input: string): Promise<void> {
    const t = this.terminal;
    const at = await MoidaSite.parse(input).address();
    t.done(`Moida 블로그 · ${at.site}`);
    this.assertRunnerFiles();
    await this.checkTools();

    const saved = this.home.runnerEnv();
    if (saved[RunnerCommand.URL] === at.site && saved[RunnerCommand.TOKEN])
      t.done('러너 기기 · 이미 연결됨 (끊었다면 콘솔 기기에서 지우고 다시 연결해요)');
    else {
      if (!t.interactive)
        throw new CliError('러너 승인은 직접 입력할 수 있는 터미널에서 해 주세요');
      if (saved[RunnerCommand.URL]) {
        const swap = await t.confirm(
          `다른 블로그(${saved[RunnerCommand.URL]})의 러너예요. ${at.site}로 바꿀까요?`,
        );
        if (!swap) throw new CliError('러너 연결을 바꾸지 않았어요');
      }
      const name = `${hostname().split('.')[0] || '내 컴퓨터'} · ${DeviceKind.RUNNER.suffix}`;
      const credential = await this.login.run(at, name, DeviceKind.RUNNER);
      this.home.saveRunnerEnv(
        { [RunnerCommand.URL]: at.site, [RunnerCommand.TOKEN]: credential.accessToken },
        `moida connect --runner (${new Date().toISOString().slice(0, 10)}, 기기 ${name})`,
      );
      t.done(`러너 기기 ${name} (${DeviceKind.RUNNER.permission}) · ${this.home.runnerFile}`);
    }
    await this.start();
  }

  /** 컴퓨터를 켤 때 함께 뜨게 하고 지금 띄운다 */
  async start(): Promise<void> {
    const t = this.terminal;
    if (!this.home.runnerEnv()[RunnerCommand.TOKEN])
      throw new CliError(
        '연결한 러너가 없어요. moida connect <블로그 주소> --runner로 먼저 연결해요',
      );
    this.assertRunnerFiles();
    if (!this.service) {
      t.say('이 컴퓨터는 자동 시작 자리가 없어요. 저장소에서 pnpm runner start로 띄워 주세요');
      return;
    }
    await this.service.start(this.launch);
    t.done(`러너 켬 · 컴퓨터를 켤 때 함께 떠요 (${this.service.file})`);
    t.say(`  로그: ${this.service.logs}`);
    if (process.platform === 'linux')
      t.say('  로그아웃한 뒤에도 돌게 하려면: loginctl enable-linger $USER');
  }

  /** 끈다. 다음에 켤 때도 뜨지 않는다. 연결(기기 토큰)은 그대로 */
  async stop(): Promise<void> {
    if (!this.service) {
      this.terminal.say('자동 시작 자리가 없는 컴퓨터예요. 띄운 터미널에서 Ctrl+C로 꺼요');
      return;
    }
    await this.service.stop();
    this.terminal.done('러너 끔 (다시 켜기: moida runner start)');
  }

  /** moida status의 줄들 */
  async lines(): Promise<string[]> {
    const site = this.home.runnerEnv()[RunnerCommand.URL];
    if (!site) return ['러너: 연결 안 됨 (moida connect <블로그 주소> --runner)'];
    if (!this.service) return [`러너: ${site} · 자동 시작 없음 (pnpm runner start)`];
    const on = await this.service.running();
    return [
      `러너: ${site} · ${on ? '돌고 있음' : '꺼짐 (moida runner start)'}`,
      `  로그: ${this.service.logs}`,
    ];
  }

  private assertRunnerFiles(): void {
    if (!existsSync(join(this.launch.cwd, 'src', 'main.ts')))
      throw new CliError(
        `러너 파일을 찾지 못했어요: ${this.launch.cwd}. Moida 저장소에서 pnpm install 뒤 실행해 주세요`,
      );
  }

  private async checkTools(): Promise<void> {
    const found: string[] = [];
    for (const tool of this.tools) {
      const version = await tool.version();
      if (version) found.push(`${tool.label} ${version}`);
    }
    if (found.length > 0) this.terminal.done(`AI CLI · ${found.join(' · ')}`);
    else
      this.terminal.say(
        `! AI CLI가 없어요. 러너는 연결되지만 일을 하려면 하나를 설치해요: ${this.tools.map((t) => t.install).join(' · ')}`,
      );
  }
}
