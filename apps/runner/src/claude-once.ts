import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AiLogin } from './ai-login';
import { AiMask } from './ai-mask';
import { ClaudeCli } from './claude-cli';
import { CliCommand } from './cli-command';

// claude -p 한 번 (도구 없음 · 세션 남기지 않음). 서버 러너가 서버 대신 짧게 생각할 때 쓴다:
// 허브의 빠른 모델(T2, hub-l2) · 명령 책 정리(T8b, hub-command-tidy) · 지난 세션 고르기(C5a, SessionChooser). 지시문은 moida-runner의 틀, 물음은 표준 입력으로.
// 열쇠는 서버의 AI 로그인이고 HOME은 이 객체만의 빈 폴더다 (사람의 설정 · 세션을 읽지 않는다)
export class ClaudeOnce {
  private readonly home: string;

  constructor(
    private readonly model: string,
    private readonly turnMs: number,
    prefix: string,
    private readonly bin = process.env.MOIDA_RUNNER_CLI ?? 'claude',
    /** 생각의 세기 (--effort). 없으면 CLI의 기본 */
    private readonly effort: string | null = null,
  ) {
    this.home = mkdtempSync(join(tmpdir(), prefix));
  }

  think(system: string, ask: string, login: AiLogin, stop: AbortSignal): Promise<string> {
    const env: Record<string, string> = {
      ...CliCommand.systemEnv(process.env),
      ...ClaudeCli.HEADLESS_ENV,
    };
    for (const name of ClaudeCli.PASSED_ENV) {
      const value = process.env[name];
      if (value !== undefined) env[name] = value;
    }
    env.HOME = this.home;
    env.CLAUDE_CONFIG_DIR = join(this.home, '.claude');
    env[login.usesApiKey ? 'ANTHROPIC_API_KEY' : 'CLAUDE_CODE_OAUTH_TOKEN'] = login.token ?? '';
    const args = [
      '-p',
      '--model',
      this.model,
      '--system-prompt',
      system,
      '--tools',
      '',
      '--no-session-persistence',
      '--output-format',
      'text',
      ...(this.effort ? ['--effort', this.effort] : []),
    ];
    return new Promise((resolve, reject) => {
      const cli = CliCommand.find(this.bin);
      const child = spawn(cli?.bin ?? this.bin, cli ? cli.args(args) : args, {
        cwd: this.home,
        env: cli ? { ...env, PATH: cli.pathFor(env.PATH) } : env,
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      let out = '';
      const timer = setTimeout(() => child.kill('SIGKILL'), this.turnMs);
      const onStop = () => child.kill('SIGKILL');
      stop.addEventListener('abort', onStop, { once: true });
      child.stdout.on('data', (chunk: Buffer) => {
        out += chunk.toString('utf8');
      });
      child.on('error', (error) => reject(error));
      child.on('close', (code) => {
        clearTimeout(timer);
        stop.removeEventListener('abort', onStop);
        if (code === 0 && out.trim() !== '') resolve(out.trim());
        else reject(new Error(code === null ? '시간이 지났어요' : `claude가 ${code}로 끝났어요`));
      });
      child.stdin.end(AiMask.hide(ask));
    });
  }
}
