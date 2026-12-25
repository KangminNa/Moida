import { AiLogin } from './ai-login';
import { ClaudeOnce } from './claude-once';
import type { Job } from './job';
import type { Json } from './json';
import { McpClient } from './mcp-client';
import type { MoidaServer } from './moida-server';
import type { PromptPack } from './prompt-pack';
import { QuickReplies } from './quick-reply';
import { QuickWords } from './quick-words';
import type { RunLog } from './redactor';

/** 책의 명령 하나 (고를 때 보는 것만) */
interface PickLine {
  readonly name: string;
  readonly summary: string;
  readonly params: unknown;
}

/** 고른 명령. label은 정해 둔 말로 골랐을 때 사람이 부른 이름 (답에 쓴다) */
interface Picked {
  readonly name: string;
  readonly args: object;
  readonly label: string | null;
}

/** 빠른 고르기의 끝: answer면 대화의 답으로 끝, brief면 Moda가 그 단락을 받고 이어받는다. 둘 다 null이면 Moda 그대로 */
export interface FastPickOutcome {
  readonly answer: string | null;
  readonly brief: string | null;
}

/** 이 일의 작업 토큰으로 부르는 명령 책 도구 (hub_commands · hub_command_run) */
export class HubPickCalls {
  constructor(private readonly mcp: McpClient) {}

  static of(mcpUrl: string, runToken: string): HubPickCalls {
    return new HubPickCalls(new McpClient(mcpUrl, runToken));
  }

  /** 지금 부를 만한 명령 (흔들리는 것 빼고)과 대화가 고른 컴퓨터의 OS (옛 서버면 빈 글자) */
  async book(stop: AbortSignal): Promise<{ os: string; lines: PickLine[] }> {
    const body = await this.mcp.call('hub_commands', {}, 0, stop);
    const lines = body
      .list('commands')
      .filter((c) => !c.flag('shaky') && !c.flag('disabled'))
      .map((c) => ({
        name: c.text('name'),
        summary: c.text('summary'),
        params: c.field('params'),
      }));
    return { os: body.text('os'), lines };
  }

  /** 스크립트의 지금 모습 그대로 (id · status · summary · did · result) */
  run(
    input: { name: string; args: object; goal: string; hubId: string; requestId: string },
    stop: AbortSignal,
  ): Promise<Json> {
    return this.mcp.call(
      'hub_command_run',
      {
        name: input.name,
        args: input.args,
        goal: input.goal.slice(0, 500),
        hub_id: input.hubId,
        request_id: input.requestId,
        wait_seconds: HubFastPick.WAIT_S,
      },
      (HubFastPick.WAIT_S + 15) * 1000,
      stop,
    );
  }
}

// 빠른 고르기 (T8d 2026-12-18, docs/허브.md 5e장). 대상 컴퓨터를 고른 대화의 새 회차에서, Moda를 띄우기 전에
// 빠른 모델(haiku) 한 번이 명령 책에서 "한 번에 끝나는 짧은 동작 하나"인지 본다. 맞으면 그 명령 하나로 끝내고 답한다.
// 결과물을 만드는 일 · 여러 단계 · 판단이 필요한 일은 고르지 않는다(pick null): Moda가 생각하고 계획을 세워 명령 여럿을 잇는다.
// 그 앞에 정해 둔 말(QuickWords, "크롬 열어줘")이면 모델도 부르지 않는다. 답은 결과에서 만든 한 줄(QuickReplies)이고,
// 결과를 읽어 답해야 하는 명령(파일 읽기 · 찾기 · 화면)은 끝난 스크립트를 Moda가 받아 답한다.
// 명령이 실패하거나 끝나지 않으면 Moda가 그 사정을 단락으로 받고 다른 길로 이어받는다 (같은 명령을 되풀이하지 않는다)
export class HubFastPick {
  static readonly MODEL = 'haiku';
  static readonly TURN_MS = 30_000;
  static readonly WAIT_S = 60;
  private static readonly NONE: FastPickOutcome = { answer: null, brief: null };
  private readonly claude: ClaudeOnce;

  constructor(
    private readonly server: Pick<MoidaServer, 'aiLogin'>,
    private readonly prompts: PromptPack,
    private readonly log: Pick<RunLog, 'info'>,
    bin?: string,
  ) {
    this.claude = new ClaudeOnce(HubFastPick.MODEL, HubFastPick.TURN_MS, 'moida-pick-', bin);
  }

  /** 빠른 고르기를 해 볼 일인가: 대상 컴퓨터가 있는 대화의 새 회차 (덧붙인 말에 답하는 일은 아니다) */
  static applies(job: Job): boolean {
    return Boolean(job.chat?.targetHubId && !job.chat.reply && job.runToken && job.instruction);
  }

  /** 일 앞에서 한 번: 명령 하나로 끝냈으면 답, 아니면 그대로의 일 (실패 · 기다림이면 넘김 글을 붙여) */
  async before(
    job: Job,
    mcpUrl: string,
    stop: AbortSignal,
  ): Promise<{ answer: string } | { job: Job }> {
    if (!HubFastPick.applies(job)) return { job };
    const fast = await this.attempt(job, HubPickCalls.of(mcpUrl, job.runToken as string), stop);
    if (fast.answer !== null) return { answer: fast.answer };
    return { job: fast.brief === null ? job : job.withBrief(fast.brief) };
  }

  async attempt(job: Job, calls: HubPickCalls, stop: AbortSignal): Promise<FastPickOutcome> {
    const hubId = job.chat?.targetHubId;
    if (!hubId) return HubFastPick.NONE;
    const began = Date.now();
    let pick: Picked | null;
    try {
      const { os, lines: book } = await calls.book(stop);
      if (book.length === 0) return HubFastPick.NONE;
      pick = HubFastPick.said(job.instruction, os, book);
      if (pick) return await this.carry(job, hubId, pick, calls, began, stop);
      const login = await this.server.aiLogin('claude', stop);
      const text = await this.claude.think(
        this.prompts.fill('hub-fast-pick'),
        JSON.stringify({ ask: job.instruction, book }),
        AiLogin.of(login.token, null, login.method),
        stop,
      );
      const read = HubFastPick.read(text, book);
      pick = read && { ...read, label: null };
    } catch {
      // 고르지 못했다: Moda가 처음부터 한다
      return HubFastPick.NONE;
    }
    if (!pick) return HubFastPick.NONE;
    return this.carry(job, hubId, pick, calls, began, stop);
  }

  /** 정해 둔 말이면 그 명령. 사람이 끈 명령 · 그 OS에서 모르는 앱이면 null (빠른 모델에게) */
  private static said(text: string, os: string, book: readonly PickLine[]): Picked | null {
    const word = QuickWords.match(text);
    const args = word?.args(os);
    if (!word || !args || !book.some((c) => c.name === word.name)) return null;
    return { name: word.name, args, label: word.label };
  }

  /** 고른 명령을 돌리고 결과로 답한다. 못 끝냈거나 결과를 읽어야 답할 수 있으면 넘김 글 */
  private async carry(
    job: Job,
    hubId: string,
    pick: Picked,
    calls: HubPickCalls,
    began: number,
    stop: AbortSignal,
  ): Promise<FastPickOutcome> {
    const picked = Date.now();
    let left = { id: '-', status: 'refused', summary: '-' };
    let answer: string | null = null;
    try {
      const ran = await calls.run(
        {
          name: pick.name,
          args: pick.args,
          goal: job.instruction,
          hubId,
          requestId: `${job.taskId}:fast`,
        },
        stop,
      );
      const status = ran.text('status');
      const unfinished = status === 'done' && QuickReplies.unfinished(ran);
      if (status === 'done' && !unfinished)
        answer = QuickReplies.of(pick.name, pick.args, ran, pick.label);
      left = {
        id: ran.text('id'),
        status: unfinished ? 'unfinished' : status,
        summary: ran.text('summary') || '-',
      };
    } catch (error) {
      left = { ...left, summary: (error as Error).message.slice(0, 300) };
    }
    const how = pick.label === null ? '빠른 모델' : '정해 둔 말';
    this.log.info(
      `${job.taskId}: 바로 실행 ${pick.name} (${how}) · 고르기 ${picked - began}ms · 실행 ${Date.now() - picked}ms · ${answer === null ? `Moda가 이어요 (${left.status})` : '끝'}`,
    );
    if (answer !== null) return { answer, brief: null };
    const args = JSON.stringify(pick.args);
    return {
      answer: null,
      brief: this.prompts.fill('hub-fast-pick-handoff', { name: pick.name, args, ...left }),
    };
  }

  /** 모델의 답 {"pick": 이름|null, "args": {...}}. 책에 없는 이름 · 모양이 틀리면 고르지 않은 것 */
  static read(text: string, book: readonly PickLine[]): { name: string; args: object } | null {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start < 0 || end <= start) return null;
    try {
      const parsed = JSON.parse(text.slice(start, end + 1)) as { pick?: unknown; args?: unknown };
      if (typeof parsed.pick !== 'string' || !book.some((c) => c.name === parsed.pick)) return null;
      const args =
        parsed.args && typeof parsed.args === 'object' && !Array.isArray(parsed.args)
          ? parsed.args
          : {};
      return { name: parsed.pick, args };
    } catch {
      return null;
    }
  }
}
