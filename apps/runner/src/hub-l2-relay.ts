import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AiLogin } from './ai-login';
import { Backoff } from './backoff';
import { ClaudeCli } from './claude-cli';
import { AccessDenied, ToolRefused } from './mcp-client';
import type { MoidaServer } from './moida-server';
import type { PromptPack } from './prompt-pack';
import type { RunLog } from './redactor';

// 서버의 빠른 모델 (T2 2026-12-18, docs/허브.md 4b장). 서버 러너만 돈다: 자기 claude가 없는 허브의 막힌 단계를
// hub_l2_take로 꺼내 Haiku 한 번(도구 없음, 세션 남기지 않음)으로 풀어 hub_l2_answer로 돌려준다.
// 열쇠는 서버의 AI 로그인(ai_login)이고 허브 컴퓨터로 내려가지 않는다. 일 대기열(next_jobs)과 따로 돈다.
// 로그에는 물음 id만 남긴다 (화면 요약 · 목표는 남기지 않는다)
export class HubL2Relay {
  static readonly WAIT_SECONDS = 20;
  static readonly MODEL = 'haiku';
  static readonly TURN_MS = 50_000;
  private readonly backoff = new Backoff(5_000, 120_000);
  private readonly home = mkdtempSync(join(tmpdir(), 'moida-l2-'));

  constructor(
    private readonly server: Pick<MoidaServer, 'hubL2' | 'aiLogin'>,
    private readonly prompts: PromptPack,
    private readonly log: RunLog,
    private readonly bin = process.env.MOIDA_RUNNER_CLI ?? 'claude',
  ) {}

  async run(stop: AbortSignal): Promise<void> {
    this.log.info('허브의 빠른 모델을 대신 맡아요');
    while (!stop.aborted) {
      try {
        const asks = await this.server.hubL2.take(HubL2Relay.WAIT_SECONDS, stop);
        this.backoff.reset();
        await Promise.all(asks.map((a) => this.answer(a.id, a.ask, stop)));
      } catch (error) {
        if (stop.aborted) break;
        if (error instanceof AccessDenied) throw error;
        if (
          error instanceof ToolRefused &&
          (error.code === 'forbidden' || /도구가 없어요/.test(error.message))
        ) {
          this.log.info('허브의 빠른 모델은 서버 러너만 맡아요. 이 고리를 끝내요');
          return;
        }
        await this.backoff.wait(stop);
      }
    }
  }

  private async answer(id: string, ask: string, stop: AbortSignal): Promise<void> {
    let body: { text: string } | { error: string };
    try {
      const login = await this.server.aiLogin('claude', stop);
      body = { text: await this.think(ask, AiLogin.of(login.token, null, login.method), stop) };
    } catch (error) {
      this.log.info(`빠른 모델이 물음 ${id.slice(0, 8)}에 답하지 못했어요`);
      body = { error: (error as Error).message.slice(0, 300) || 'failed' };
    }
    await this.server.hubL2.answer(id, body).catch(() => undefined);
  }

  /** claude -p 한 번. 지시문은 moida-runner의 hub-l2 틀, 물음은 표준 입력으로 */
  think(ask: string, login: AiLogin, stop: AbortSignal): Promise<string> {
    const env: Record<string, string> = { ...ClaudeCli.HEADLESS_ENV };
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
      HubL2Relay.MODEL,
      '--system-prompt',
      this.prompts.fill('hub-l2'),
      '--tools',
      '',
      '--no-session-persistence',
      '--output-format',
      'text',
    ];
    return new Promise((resolve, reject) => {
      const child = spawn(this.bin, args, {
        cwd: this.home,
        env,
        stdio: ['pipe', 'pipe', 'ignore'],
      });
      let out = '';
      const timer = setTimeout(() => child.kill('SIGKILL'), HubL2Relay.TURN_MS);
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
      child.stdin.end(ask);
    });
  }
}
