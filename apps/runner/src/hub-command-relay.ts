import { AiLogin } from './ai-login';
import { Backoff } from './backoff';
import { ClaudeOnce } from './claude-once';
import { AccessDenied, ToolRefused } from './mcp-client';
import type { MoidaServer } from './moida-server';
import type { PromptPack } from './prompt-pack';
import type { RunLog } from './redactor';

// 명령 책 정리 (T8b 2026-12-18, docs/허브.md 5e장). 서버 러너만 돈다: 서버의 명령 큐(명령 없이 해낸 스크립트 ·
// 명령이 실패한 뒤 해낸 스크립트)를 hub_command_take로 하나씩 꺼내, 보통 모델 한 번(도구 없음)으로 새 명령 · 새 판을
// 남길지 따져 hub_command_tidy_answer로 답 글 그대로 돌려준다. 규칙(근거 · 하루 판 수 · 사람이 고른 판)은 서버가 본다.
// 큐가 비면 1분 쉰다. 로그에는 피드백 id만 남긴다 (목표 · 화면 글은 남기지 않는다)
export class HubCommandRelay {
  static readonly MODEL = 'sonnet';
  static readonly TURN_MS = 120_000;
  static readonly IDLE_MS = 60_000;
  private readonly backoff = new Backoff(5_000, 300_000);
  private readonly claude: ClaudeOnce;

  constructor(
    private readonly server: Pick<MoidaServer, 'hubCommands' | 'aiLogin'>,
    private readonly prompts: PromptPack,
    private readonly log: RunLog,
    bin?: string,
  ) {
    this.claude = new ClaudeOnce(HubCommandRelay.MODEL, HubCommandRelay.TURN_MS, 'moida-cmd-', bin);
  }

  async run(stop: AbortSignal): Promise<void> {
    this.log.info('명령 책 정리를 맡아요');
    while (!stop.aborted) {
      try {
        const item = await this.server.hubCommands.take(stop);
        this.backoff.reset();
        if (item) await this.tidy(item.id, item.ask, stop);
        else await HubCommandRelay.sleep(HubCommandRelay.IDLE_MS, stop);
      } catch (error) {
        if (stop.aborted) break;
        if (error instanceof AccessDenied) throw error;
        if (
          error instanceof ToolRefused &&
          (error.code === 'forbidden' || /도구가 없어요/.test(error.message))
        ) {
          this.log.info('명령 책 정리는 서버 러너만 맡아요. 이 고리를 끝내요');
          return;
        }
        await this.backoff.wait(stop);
      }
    }
  }

  private async tidy(id: string, ask: string, stop: AbortSignal): Promise<void> {
    let body: { text: string } | { error: string };
    try {
      const login = await this.server.aiLogin('claude', stop);
      body = {
        text: await this.claude.think(
          this.prompts.fill('hub-command-tidy'),
          ask,
          AiLogin.of(login.token, null, login.method),
          stop,
        ),
      };
    } catch (error) {
      if (stop.aborted) return;
      this.log.info(`명령 책 정리가 ${id.slice(0, 8)}을 풀지 못했어요`);
      body = { error: (error as Error).message.slice(0, 300) || 'failed' };
    }
    await this.server.hubCommands.answer(id, body);
  }

  private static sleep(ms: number, stop: AbortSignal): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(done, ms);
      function done() {
        clearTimeout(timer);
        stop.removeEventListener('abort', done);
        resolve();
      }
      stop.addEventListener('abort', done, { once: true });
    });
  }
}
