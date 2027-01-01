import { AiLogin } from './ai-login';
import { Backoff } from './backoff';
import { ClaudeOnce } from './claude-once';
import type { TidyQueue } from './hub-tidy-calls';
import { AccessDenied, ToolRefused } from './mcp-client';
import type { MoidaServer } from './moida-server';
import { PromptPack } from './prompt-pack';
import type { RunLog } from './redactor';

// 정리 큐 (docs/허브.md 5e · 5r장, docs/세션.md 12장). 서버 러너만 돈다: 큐에서 하나씩 꺼내 모델 한 번(도구 없음)에 묻고
// 답 글 그대로 돌려준다. 규칙(근거 · 하루 판 수 · 사람이 고른 판)은 서버가 본다. 큐가 비면 1분 쉰다.
// 로그에는 꺼낸 것의 id만 남긴다 (목표 · 화면 글은 남기지 않는다)
//   command: 명령 없이 해낸 스크립트 · 명령이 실패한 뒤 해낸 스크립트 → 새 명령 · 새 판 (T8b 2026-12-18)
//   note: 화면을 보며 한 일의 자취 → 앱별 사용법 (V3b 2026-12-22)
//   rule: 조용해진 세션에서 사람이 한 말 → 되풀이된 지적의 규칙 (2026-12-27)
//   end: 조용해진 세션 → 결론 여덟 줄 (2026-12-30)
//   left: 지난 세션에 남은 일과 그 뒤의 세션 → 끝난 줄 끄기 (2027-01-01)
const QUEUES = {
  command: { label: '명령 책 정리', model: 'sonnet', prompt: 'hub-command-tidy' },
  note: { label: '앱별 사용법 정리', model: 'haiku', prompt: 'hub-note-tidy' },
  rule: { label: '되풀이된 지적 정리', model: 'haiku', prompt: 'session-rules' },
  end: { label: '세션의 결론 정리', model: 'haiku', prompt: 'session-notes' },
  left: { label: '끝난 일 정리', model: 'haiku', prompt: 'session-left' },
} as const;

export class HubTidyRelay {
  static readonly TURN_MS = 120_000;
  static readonly IDLE_MS = 60_000;
  private readonly backoff = new Backoff(5_000, 300_000);
  private readonly claude: ClaudeOnce;
  private readonly label: string;

  constructor(
    private readonly queue: TidyQueue,
    private readonly server: Pick<MoidaServer, 'hubTidy' | 'aiLogin'>,
    private readonly prompts: PromptPack,
    private readonly log: RunLog,
    bin?: string,
  ) {
    const { label, model } = QUEUES[queue];
    this.label = label;
    this.claude = new ClaudeOnce(model, HubTidyRelay.TURN_MS, 'moida-tidy-', bin);
  }

  /** 큐마다 하나씩 나란히 */
  static async all(
    server: MoidaServer,
    skillsDir: string,
    log: RunLog,
    stop: AbortSignal,
  ): Promise<void> {
    const prompts = PromptPack.read(skillsDir);
    const relays = (['command', 'note', 'rule', 'end', 'left'] as const).map(
      (q) => new HubTidyRelay(q, server, prompts, log),
    );
    await Promise.all(relays.map((r) => r.run(stop)));
  }

  async run(stop: AbortSignal): Promise<void> {
    this.log.info(`${this.label}를 맡아요`);
    while (!stop.aborted) {
      try {
        const item = await this.server.hubTidy.take(this.queue, stop);
        this.backoff.reset();
        if (item) await this.tidy(item.id, item.ask, stop);
        else await HubTidyRelay.sleep(HubTidyRelay.IDLE_MS, stop);
      } catch (error) {
        if (stop.aborted) break;
        if (error instanceof AccessDenied) throw error;
        if (
          error instanceof ToolRefused &&
          (error.code === 'forbidden' || /도구가 없어요/.test(error.message))
        ) {
          this.log.info(`${this.label}는 서버 러너만 맡아요. 이 고리를 끝내요`);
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
          this.prompts.fill(QUEUES[this.queue].prompt),
          ask,
          AiLogin.of(login.token, null, login.method),
          stop,
        ),
      };
    } catch (error) {
      if (stop.aborted) return;
      this.log.info(`${this.label}가 ${id.slice(0, 8)}을 풀지 못했어요`);
      body = { error: (error as Error).message.slice(0, 300) || 'failed' };
    }
    await this.server.hubTidy.answer(this.queue, id, body);
  }

  private static sleep(ms: number, stop: AbortSignal): Promise<void> {
    // 이미 멈췄으면 abort가 다시 오지 않는다
    if (stop.aborted) return Promise.resolve();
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
