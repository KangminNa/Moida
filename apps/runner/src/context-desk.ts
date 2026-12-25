import { AiLogins } from './ai-login';
import { EngineAdapters } from './engine-adapter';
import { Json } from './json';
import { McpClient } from './mcp-client';
import { MoidaServer } from './moida-server';
import { PromptPack } from './prompt-pack';
import { QuickModels } from './quick-models';
import type { RunnerConfig } from './runner-config';
import type { SessionChooser } from './session-chooser';

/** 붙일 것을 찾은 결과. none: 볼 지난 세션이 없음, failed: 늦거나 고르지 못함 */
export type ContextState = 'attached' | 'none' | 'failed';

/** 앱의 부탁 한 줄 (앱의 ModaRunner.context와 같은 모양) */
interface Ask {
  readonly id: string;
  readonly request: string;
  readonly client: string;
  readonly cwd: string | null;
  /** 지난 세션 읽기(memory) 기기의 토큰. 앱의 기기는 세션을 읽지 못한다 */
  readonly token: string;
  readonly ms: number;
}

/**
 * 사람의 Claude Code · Codex 첫 질문에 붙일 지난 세션 (F1, docs/세션.md 11장). 앱 안의 러너만 한다:
 *   앱의 "context <JSON>" 줄 → 빠른 모델이 고르기(SessionChooser) → session_plan의 chosen → "context <JSON>" 줄로 답
 * 카드 · 계획은 지난 세션 읽기 기기의 토큰으로, 빠른 모델의 로그인은 이 컴퓨터의 것, 없으면 러너의 토큰으로 서버에서 받는다.
 * 고르지 못하면 점수로 고르지 않고 붙이지 않는다: 사람의 질문 앞에 틀린 것을 붙이는 것보다 낫다 (점수의 정확도 0.10, 세션.md 10장)
 */
export class ContextDesk {
  /** 한 번에 하는 부탁. 넘으면 붙이지 않는다 */
  static readonly PARALLEL = 2;
  /** 고른 뒤 묶음 글을 받을 시간 */
  static readonly PLAN_MS = 1500;
  /** 묶음 글의 글자 예산과 붙일 글 전체의 상한. Codex는 훅의 글이 1만 바이트쯤을 넘으면 파일로 뺀다 */
  static readonly BUDGET = 2400;
  static readonly MAX = 3000;
  private busy = 0;

  constructor(
    private readonly chooser: Pick<SessionChooser, 'choose'>,
    private readonly prompts: PromptPack,
    private readonly mcpFor: (token: string) => Pick<McpClient, 'call'>,
  ) {}

  static of(config: RunnerConfig, token: () => string): ContextDesk {
    const server = new MoidaServer(new McpClient(config.mcpUrl, token), null);
    const prompts = PromptPack.read(config.skillsDir);
    const logins = new AiLogins(server, config.ownLogins, EngineAdapters.ownMethodOf);
    const { chooser } = new QuickModels(server, logins, config.skillsDir, { info: () => {} });
    return new ContextDesk(chooser, prompts, (t) => new McpClient(config.mcpUrl, t));
  }

  /** 부탁 한 줄에 답 한 줄. 모양이 틀린 부탁은 빈 줄도 없이 버린다 */
  async answer(body: string): Promise<string> {
    const ask = ContextDesk.read(body);
    if (!ask) return '';
    const found = this.busy >= ContextDesk.PARALLEL ? ContextDesk.FAILED : await this.find(ask);
    return `context ${JSON.stringify({ id: ask.id, ...found })}\n`;
  }

  private static readonly FAILED: { state: ContextState; text: string } = {
    state: 'failed',
    text: '',
  };

  private async find(ask: Ask): Promise<{ state: ContextState; text: string }> {
    this.busy++;
    try {
      const mcp = this.mcpFor(ask.token) as McpClient;
      const of = {
        request: ask.request,
        client: ask.client,
        ms: Math.max(1000, ask.ms - ContextDesk.PLAN_MS),
      };
      const chosen = await this.chooser.choose(of, mcp, new AbortController().signal);
      if (!chosen) return ContextDesk.FAILED;
      const plan = mcp.call(
        'session_plan',
        {
          request: ask.request,
          chosen: chosen.turns,
          client_session: ask.client,
          budget: ContextDesk.BUDGET,
          ...(ask.cwd ? { cwd: ask.cwd } : {}),
        },
        0,
        AbortSignal.timeout(ContextDesk.PLAN_MS),
      );
      if (chosen.turns.length === 0) {
        // 볼 세션이 없다는 것도 남긴다. 사람의 질문은 기다리게 하지 않는다
        plan.catch(() => null);
        return { state: 'none', text: '' };
      }
      const text = (await plan).optionalText('text')?.trim() ?? '';
      if (!text) return { state: 'none', text: '' };
      const full = this.prompts.fill('context-tool', { text });
      return { state: 'attached', text: full.slice(0, ContextDesk.MAX) };
    } catch {
      return ContextDesk.FAILED;
    } finally {
      this.busy--;
    }
  }

  private static read(body: string): Ask | null {
    try {
      const j = Json.of(JSON.parse(body));
      const ask = {
        id: j.text('id'),
        request: j.text('request').slice(0, 4000),
        client: j.text('client'),
        cwd: j.optionalText('cwd'),
        token: j.text('token'),
        ms: j.number('ms'),
      };
      return ask.id && ask.request.trim() && ask.client && ask.token ? ask : null;
    } catch {
      return null;
    }
  }
}
