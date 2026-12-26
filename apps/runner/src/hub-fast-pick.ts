import { AiLogin } from './ai-login';
import { ClaudeOnce } from './claude-once';
import { FastChoice, type FastStep, type FastWay } from './fast-choice';
import { HubPickCalls, type PickLine } from './hub-pick-calls';
import type { Job } from './job';
import type { Json } from './json';
import type { MoidaServer } from './moida-server';
import type { PromptPack } from './prompt-pack';
import { QuickReplies } from './quick-reply';
import { QuickWords } from './quick-words';
import type { RunLog } from './redactor';

/** 빠른 길의 끝: answer면 대화의 답으로 끝, brief면 Moda가 그 단락을 받고 이어받는다. 둘 다 null이면 Moda 그대로 */
export interface FastPickOutcome {
  readonly answer: string | null;
  readonly brief: string | null;
}

/** 스크립트 하나를 돌린 뒤 */
interface Ran {
  readonly name: string;
  readonly args: object;
  readonly id: string;
  /** 스크립트의 상태. 끝났는데 화면 일이 덜 됐으면 unfinished, 서버가 받지 않았으면 refused */
  readonly status: string;
  readonly summary: string;
  /** 답할 때 읽는 결과. 끝나지 않았으면 null */
  readonly script: Json | null;
}

// 빠른 길 (T8d 2026-12-18, 네 갈래 2026-12-26, docs/허브.md 5e장). 대상 컴퓨터를 고른 대화의 새 회차에서 Moda를 띄우기 전에
// 빠른 모델(haiku)이 앞 대화와 명령 책을 보고 길 하나를 고른다:
//   answer(바로 답할 말) · run(명령 3개까지) · screen(화면을 보며 할 일 하나) · big(Moda가 생각하고 계획한다)
// 그 앞에 정해 둔 말(QuickWords, "크롬 열어줘")이면 모델도 부르지 않는다. 보내기 · 지우기 · 결제 · 로그인은 묻지도 않고 Moda에게 간다.
// 답은 결과에서 만든 한 줄(QuickReplies)이거나, 읽어야 답할 수 있으면 빠른 모델이 한두 문장으로 쓴다.
// 실패하거나 끝나지 않으면 Moda가 그 사정을 단락으로 받고 이어받는다 (한 것을 되풀이하지 않는다). 권한 · 확인은 서버와 앱이 그대로 본다
export class HubFastPick {
  static readonly MODEL = 'haiku';
  static readonly TURN_MS = 15_000;
  /** 큰 일로 넘길 때 먼저 보이는 한 줄 */
  static readonly GATHERING = '자료부터 모을게요';
  private static readonly BEFORE_MAX = 600;
  private static readonly RESULT_MAX = 8_000;
  /** 이보다 짧은 말("응 그렇게 해")은 앞의 답까지 봐야 뜻이 있다 */
  private static readonly SHORT = 15;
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

  /** 해 볼 일인가: 대상 컴퓨터가 있는 대화의 새 회차 (덧붙인 말에 답하는 일은 아니다) */
  static applies(job: Job): boolean {
    return Boolean(job.chat?.targetHubId && !job.chat.reply && job.runToken && job.instruction);
  }

  /** 일 앞에서 한 번: 끝냈으면 답, 아니면 그대로의 일 (실패 · 기다림이면 넘김 글을 붙여) */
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
    const began = Date.now();
    let way: FastWay;
    let label: string | null = null;
    try {
      const { os, lines } = await calls.book(stop);
      if (lines.length === 0) return HubFastPick.NONE;
      const word = HubFastPick.word(job.instruction, os, lines);
      label = word?.label ?? null;
      way = word
        ? { do: 'run', steps: [word.step], read: false }
        : await this.choose(job, FastChoice.offered(lines), stop);
    } catch {
      // 고르지 못했다: Moda가 처음부터 한다
      return HubFastPick.NONE;
    }
    const chose = Date.now() - began;
    const how = label === null ? '빠른 모델' : '정해 둔 말';
    if (way.do === 'big') {
      this.log.info(`${job.taskId}: 빠른 길 big · 고르기 ${chose}ms · Moda가 해요`);
      await calls.tell(HubFastPick.GATHERING, stop);
      return HubFastPick.NONE;
    }
    if (way.do === 'answer') {
      this.log.info(`${job.taskId}: 빠른 길 answer · 고르기 ${chose}ms · 끝`);
      return { answer: way.text, brief: null };
    }
    const began2 = Date.now();
    const ran =
      way.do === 'screen'
        ? [await this.screen(job, way, calls, stop)]
        : await this.steps(job, way.steps, calls, stop);
    const worked = Date.now() - began2;
    const began3 = Date.now();
    const read = way.do === 'screen' || way.read || way.steps.length > 1;
    const answer = await this.answer(job, ran, read, label, stop);
    const last = ran.at(-1) as Ran;
    this.log.info(
      `${job.taskId}: 빠른 길 ${way.do} ${ran.map((r) => r.name).join(' → ')} (${how}) · 고르기 ${chose}ms · 실행 ${worked}ms · 답 ${Date.now() - began3}ms · ${answer === null ? `Moda가 이어요 (${last.status})` : '끝'}`,
    );
    return answer === null ? { answer, brief: this.handoff(ran) } : { answer, brief: null };
  }

  /** 정해 둔 말이면 그 명령. 사람이 끈 명령 · 그 OS에서 모르는 앱이면 null (빠른 모델에게) */
  private static word(
    text: string,
    os: string,
    book: readonly PickLine[],
  ): { step: FastStep; label: string } | null {
    const word = QuickWords.match(text);
    const args = word?.args(os);
    if (!word || !args || !book.some((c) => c.name === word.name)) return null;
    return { step: { name: word.name, args }, label: word.label };
  }

  private async choose(job: Job, book: readonly PickLine[], stop: AbortSignal): Promise<FastWay> {
    const before = job.chat?.recent(HubFastPick.BEFORE_MAX) ?? [];
    const said = job.instruction;
    const meant =
      said.trim().length <= HubFastPick.SHORT ? `${said} ${before.at(-1)?.[1] ?? ''}` : said;
    if (FastChoice.heavy(meant)) return { do: 'big' };
    const lines = book.map(({ name, summary, params }) => ({ name, summary, params }));
    const text = await this.think('hub-fast-pick', { before, ask: said, book: lines }, stop);
    return FastChoice.read(text, book);
  }

  private async think(prompt: string, ask: object, stop: AbortSignal): Promise<string> {
    const login = await this.server.aiLogin('claude', stop);
    return this.claude.think(
      this.prompts.fill(prompt),
      JSON.stringify(ask),
      AiLogin.of(login.token, null, login.method),
      stop,
    );
  }

  /** 명령을 차례로. 하나라도 끝내지 못하면 거기서 멈춘다 */
  private async steps(
    job: Job,
    steps: readonly FastStep[],
    calls: HubPickCalls,
    stop: AbortSignal,
  ): Promise<Ran[]> {
    const ran: Ran[] = [];
    for (const [i, step] of steps.entries()) {
      const input = {
        ...step,
        goal: job.instruction,
        hubId: job.chat?.targetHubId as string,
        requestId: `${job.taskId}:fast${i === 0 ? '' : i + 1}`,
      };
      const one = await HubFastPick.ran(step.name, step.args, () => calls.run(input, stop));
      ran.push(one);
      if (one.status !== 'done') break;
    }
    return ran;
  }

  private screen(
    job: Job,
    way: { goal: string; app: string | null },
    calls: HubPickCalls,
    stop: AbortSignal,
  ): Promise<Ran> {
    const input = {
      goal: way.goal,
      app: way.app,
      hubId: job.chat?.targetHubId as string,
      requestId: `${job.taskId}:screen`,
    };
    return HubFastPick.ran('hub_do', { goal: way.goal, ...(way.app ? { app: way.app } : {}) }, () =>
      calls.screen(input, stop),
    );
  }

  private static async ran(name: string, args: object, call: () => Promise<Json>): Promise<Ran> {
    try {
      const script = await call();
      const done = script.text('status') === 'done';
      // hub_do는 못 끝내도 done이다: 결과의 done이 끝을 말한다
      const half =
        done &&
        (QuickReplies.unfinished(script) ||
          script.child('result').list('outputs')[0]?.field('done') === false);
      return {
        name,
        args,
        id: script.text('id') || '-',
        status: half ? 'unfinished' : script.text('status'),
        summary: script.text('summary') || '-',
        script: done && !half ? script : null,
      };
    } catch (error) {
      const summary = (error as Error).message.slice(0, 300);
      return { name, args, id: '-', status: 'refused', summary, script: null };
    }
  }

  /** 다 끝났으면 답 한 줄. 결과를 읽어야 답할 수 있으면 빠른 모델이 한두 문장으로. 답하지 못하면 null */
  private async answer(
    job: Job,
    ran: readonly Ran[],
    read: boolean,
    label: string | null,
    stop: AbortSignal,
  ): Promise<string | null> {
    if (ran.some((r) => r.script === null)) return null;
    const scripts = ran.map((r) => r.script as Json);
    if (scripts.some((s) => QuickReplies.previewed(s))) return QuickReplies.PREVIEWED;
    const only = ran[0] as Ran;
    const told = read ? null : QuickReplies.of(only.name, only.args, scripts[0] as Json, label);
    if (told !== null) return told;
    const did = ran.map(({ name, args }, i) => ({
      name,
      args,
      outputs: (scripts[i] as Json).child('result').field('outputs') ?? null,
    }));
    // 다 싣지 못하면 빠른 모델이 잘린 것으로 답하지 않게 Moda가 읽는다
    if (JSON.stringify(did).length > HubFastPick.RESULT_MAX) return null;
    const before = job.chat?.recent(HubFastPick.BEFORE_MAX) ?? [];
    try {
      const ask = { before, ask: job.instruction, did };
      return FastChoice.said(await this.think('hub-fast-answer', ask, stop));
    } catch {
      return null;
    }
  }

  private handoff(ran: readonly Ran[]): string {
    const runs = ran
      .map(
        (r) =>
          `- ${r.name} ${JSON.stringify(r.args)} · 스크립트 ${r.id} · 상태 ${r.status} · ${r.summary}`,
      )
      .join('\n');
    return this.prompts.fill('hub-fast-pick-handoff', { runs });
  }
}
