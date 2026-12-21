import type { AiTool } from './ai-tool';
import { ClaudeCode } from './claude-code';
import { Codex } from './codex';
import { ConnectCommand } from './connect.command';
import { DeviceLogin } from './device-login';
import { NewsSetup } from './news-setup';
import { SessionPlanSurveyCommand } from './session-plan-survey.command';
import { SessionPushCommand } from './session-push.command';
import { SessionSurveyCommand } from './session-survey.command';
import { Shell } from './shell';
import { SkillPackage } from './skill';
import { StatusCommand } from './status.command';
import { CliError, Terminal } from './terminal';

// 작업하는 컴퓨터의 AI 도구를 Moida 서버에 연결하는 명령. 저장소에서는 `pnpm moida …`, npm 배포 뒤에는 npx로 부른다.
// ChatGPT·Claude 앱(웹·데스크톱 채팅)은 이 명령이 아니라 콘솔의 기기 시트 안내를 따른다.
const HELP = `moida: 작업하는 컴퓨터의 AI 도구를 Moida 서버에 연결한다

  moida connect <서버 주소> [--tool claude-code|codex] [--yes]
      스킬 넣기 + MCP 등록 + 로그인 + 연결 확인
      Claude Code는 팀 소식도: 소식 기기(소식 읽기만) + 말을 걸 때마다 소식을 덧붙이는 훅 + 상태 줄
  moida status [--tool claude-code|codex]   넣은 스킬과 연결 상태, 소식 기기와 훅
  moida session survey [--tool claude|codex] [--since 2026-11-01] [--json]
      이 컴퓨터의 세션 파일에 어떤 줄 종류 · 칸이 얼마나 있는지 센다 (글 내용은 세지도 보내지도 않음)
  moida session plan-survey [질문.json] [--turns 20] [--top 20] [--self 50] [--now 날짜] [--json]
      질문마다 어떤 회차를 볼지 AI 없이 골라 보고 정답과 견준다. 회차마다 다음 질문으로 한 판정과 표본(--turns)도
      (context 계획 C0 · C1, 어디로도 보내지 않음)
  moida session push [--tool claude|codex] [--since 2026-11-01] [--yes]
      세션 파일을 연결한 서버에 원본으로 옮긴다. 세션 기기(세션 올리기만)를 처음 한 번 만들고,
      보낸 데부터 이어 보낸다 (보낸 자리 ~/.moida/sessions-pushed.json)

ChatGPT · Claude 앱은 콘솔 › 기기에서 연결해요.`;

async function main(argv: readonly string[]): Promise<void> {
  const [command, ...rest] = argv;
  const option = (name: string) => {
    const at = rest.indexOf(name);
    return at >= 0 ? (rest[at + 1] ?? '') : null;
  };
  const values = new Set(['--tool', '--since', '--turns', '--top', '--self', '--now'].map(option));
  const args = rest.filter(
    (a, i) => !a.startsWith('-') && !(values.has(a) && rest[i - 1]?.startsWith('--')),
  );
  const terminal = new Terminal(rest.includes('--yes') || rest.includes('-y'));
  if (command === 'session' && args[0] === 'survey')
    return new SessionSurveyCommand(terminal).run({
      tool: option('--tool'),
      since: option('--since'),
      json: rest.includes('--json'),
    });
  if (command === 'session' && args[0] === 'plan-survey')
    return new SessionPlanSurveyCommand(terminal).run({
      questions: args[1] ?? null,
      tool: option('--tool'),
      since: option('--since'),
      turns: option('--turns'),
      top: option('--top'),
      self: option('--self'),
      now: option('--now'),
      json: rest.includes('--json'),
    });
  const shell = new Shell();
  const login = new DeviceLogin(terminal, shell);
  const sessions = new SessionPushCommand(terminal, login);
  if (command === 'session' && args[0] === 'push')
    return sessions.run({ tool: option('--tool'), since: option('--since') });
  const tools: Record<string, AiTool> = {
    'claude-code': new ClaudeCode(shell),
    codex: new Codex(shell),
  };
  const tool = tools[option('--tool') ?? 'claude-code'];
  if (!tool) throw new CliError(`--tool은 ${Object.keys(tools).join(' · ')} 중 하나예요`);
  const skills = SkillPackage.bundled();
  const settings = tool.settingsFile;
  const devices = settings ? [new NewsSetup(terminal, settings, login)] : [];
  if (command === 'connect' && args[0])
    return new ConnectCommand(terminal, tool, skills, devices).run(args[0]);
  if (command === 'status')
    return new StatusCommand(terminal, tool, skills, devices, [sessions.state()]).run();
  terminal.say(HELP);
  if (command) process.exitCode = 1;
}

main(process.argv.slice(2)).catch((error: unknown) => {
  if (error instanceof CliError) process.stderr.write(`✗ ${error.message}\n`);
  else process.stderr.write(`${(error as Error).stack ?? String(error)}\n`);
  process.exitCode = 1;
});
