import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AiTool } from './ai-tool';
import { ClaudeCode } from './claude-code';
import { Codex } from './codex';
import { ConnectCommand } from './connect.command';
import { DeviceLogin } from './device-login';
import { MoidaHome } from './moida-home';
import { NewsSetup } from './news-setup';
import { RunnerCommand } from './runner.command';
import { RunnerLaunch, RunnerService } from './runner-service';
import { Shell } from './shell';
import { SkillPackage } from './skill';
import { StatusCommand } from './status.command';
import { CliError, Terminal } from './terminal';

// 작업하는 컴퓨터의 AI 도구를 Moida 블로그에 연결하는 명령. 저장소에서는 `pnpm moida …`, npm 배포 뒤에는 npx로 부른다.
// ChatGPT·Claude 앱(웹·데스크톱 채팅)은 이 명령이 아니라 블로그 관리 화면의 기기 시트 안내를 따른다.
const HELP = `moida: 작업하는 컴퓨터의 AI 도구를 Moida 블로그에 연결한다

  moida connect <블로그 주소> [--tool claude-code|codex] [--yes]
      스킬 넣기 + MCP 등록 + 로그인 + 연결 확인
      Claude Code는 팀 소식도: 소식 기기(소식 읽기만) + 말을 걸 때마다 소식을 덧붙이는 훅 + 상태 줄
  moida connect <블로그 주소> --runner
      이 컴퓨터를 러너로: 브라우저에서 승인하면 러너 기기 토큰을 ~/.moida/runner.env에 두고,
      컴퓨터를 켤 때 러너가 함께 뜨게 한다 (Linux systemd · Mac launchd)
  moida runner start | stop   러너 켜기 · 끄기 (끄면 다음 부팅에도 뜨지 않는다)
  moida status [--tool claude-code|codex]   넣은 스킬과 연결 상태, 소식 기기와 훅, 러너

ChatGPT · Claude 앱은 블로그 관리 화면 → 기기에서 연결해요.`;

async function main(argv: readonly string[]): Promise<void> {
  const [command, ...rest] = argv;
  const option = (name: string) => {
    const at = rest.indexOf(name);
    return at >= 0 ? (rest[at + 1] ?? '') : null;
  };
  const values = new Set([option('--tool')]);
  const args = rest.filter(
    (a, i) => !a.startsWith('-') && !(values.has(a) && rest[i - 1]?.startsWith('--')),
  );
  const terminal = new Terminal(rest.includes('--yes') || rest.includes('-y'));
  const shell = new Shell();
  const tools: Record<string, AiTool> = {
    'claude-code': new ClaudeCode(shell),
    codex: new Codex(shell),
  };
  const tool = tools[option('--tool') ?? 'claude-code'];
  if (!tool) throw new CliError(`--tool은 ${Object.keys(tools).join(' · ')} 중 하나예요`);
  const skills = SkillPackage.bundled();
  const settings = tool.settingsFile;
  const login = new DeviceLogin(terminal, shell);
  const devices = settings ? [new NewsSetup(terminal, settings, login)] : [];
  const runner = new RunnerCommand(
    terminal,
    login,
    new MoidaHome(join(homedir(), '.moida')),
    RunnerLaunch.fromRepo(resolve(__dirname, '../../../apps/runner')),
    RunnerService.of(shell, homedir()),
    Object.values(tools),
  );
  if (command === 'connect' && args[0] && rest.includes('--runner')) return runner.connect(args[0]);
  if (command === 'connect' && args[0])
    return new ConnectCommand(terminal, tool, skills, devices).run(args[0]);
  if (command === 'runner' && args[0] === 'start') return runner.start();
  if (command === 'runner' && args[0] === 'stop') return runner.stop();
  if (command === 'status') return new StatusCommand(terminal, tool, skills, devices, runner).run();
  terminal.say(HELP);
  if (command) process.exitCode = 1;
}

main(process.argv.slice(2)).catch((error: unknown) => {
  if (error instanceof CliError) process.stderr.write(`✗ ${error.message}\n`);
  else process.stderr.write(`${(error as Error).stack ?? String(error)}\n`);
  process.exitCode = 1;
});
