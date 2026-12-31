import { randomUUID } from 'node:crypto';
import { AiMask } from './ai-mask';
import { type AiChild, type AiProcess, ChildExit } from './ai-process';
import { CodexLines } from './codex-lines';
import { Json } from './json';

/** 이어받을 앞 세션 */
export interface CodexResume {
  readonly thread: string;
  /** 이어 쓰지 않고 새 세션으로 가르는가 (터미널에서 연 세션, 허브.md 5p-7) */
  readonly fork: boolean;
  /** 앞 대화를 뺀 지시 */
  readonly prompt: string;
  /** 빈 글이면 CLI의 기본 */
  readonly model: string;
  readonly effort: string;
  readonly sandbox: string;
}

/** 두 방식으로 Codex를 띄우는 법과 첫 지시 */
export interface CodexOpening {
  /** 새로 시작할 때의 지시 (앞 대화를 글로 싣는다) */
  readonly prompt: string;
  /** 없으면 새로 시작한다 */
  readonly resume: CodexResume | null;
  /** 세션 파일을 남기는가 */
  readonly keep: boolean;
  /** 지시에 붙일 사진의 절대 경로 */
  readonly photos: readonly string[];
  readonly cwd: string;
  /** codex app-server를 표준 입력을 연 채로 */
  talk(onLine: (line: string) => void): AiProcess;
  /** codex exec (말 하나를 받고 끝난다) */
  exec(): AiProcess;
}

interface Said {
  readonly text: string;
  readonly uuid: string;
  /** 붙일 사진의 절대 경로 */
  readonly photos: readonly string[];
}

/**
 * 일하는 도중에 말을 받는 Codex (이어서 말하기 2단계, 2026-12-30): 공식 CLI의 `codex app-server`와 표준 입출력의 JSON 한 줄씩으로 말한다.
 *   시작     initialize → thread/start → turn/start(지시와 사진)
 *   이어받기 thread/start 대신 thread/resume. 거절되면(세션 파일이 없음 등) 새로 시작하고 지시도 앞 대화를 실은 것으로 준다.
 *            모델 · 강도 · sandbox는 그대로 두면 앞 실행의 값이 남아 이번 값을 알려 준다 (0.164.0 · 0.180.0에서 잼).
 *            CLI의 기본을 쓰는 일이면 기본이 무엇인지 model/list로 묻는다
 *   가르기   터미널의 세션이면 thread/fork. 나머지는 이어받기와 같다. 승인 방식도 원본의 값(보통 on-request)이 따라와 never로 알려 준다
 *   도중     turn/steer. AI는 하던 도구가 끝나면 읽는다. 답을 쓰던 중이면 멈추고 새 말까지 넣어 다시 쓴다
 *   늦은 말  그 차례가 막 끝나 거절되면 같은 대화의 새 차례로 준다 (한 번 더 답하고 답을 잇는다)
 *   물음     권한을 더 달라는 물음은 모두 거절한다 (approval_policy never라 보통 오지 않는다)
 *   끝       endInput을 들으면 하던 차례를 끝내고 닫는다
 * 첫 차례가 시작되지 않으면 AI가 한 일이 없으므로 codex exec로 다시 띄운다. 그때는 도중에 온 말을 읽지 못하고 서버가 따로 답한다.
 * app-server는 CLI가 실험 기능으로 적어 둔 것이라 이 길을 남긴다.
 */
export class CodexTalk implements AiChild {
  /** 이 안에 첫 차례가 시작되지 않으면 codex exec로 */
  private static readonly START_MS = 60_000;
  /** 닫은 뒤 스스로 끝나기를 기다리는 시간 */
  private static readonly LEAVE_MS = 5_000;
  /** JSON-RPC의 "모르는 메서드" */
  private static readonly REFUSED = { code: -32601, message: '러너는 물음에 답하지 않아요' };

  readonly exited: Promise<ChildExit>;
  private child: AiProcess;
  private lines = CodexLines.fresh();
  /** 물은 것의 번호 → 답을 받을 곳 */
  private readonly answers = new Map<number, (answer: Json) => void>();
  private asked = 0;
  private thread = '';
  private model = '';
  private resumed = false;
  /** 도는 차례. 없으면 null */
  private turn: string | null = null;
  /** 차례를 열어 달라고 했고 아직 시작하지 않았다 */
  private starting = false;
  /** 첫 차례가 시작됐는가 */
  private began = false;
  /** 아직 주지 못한 말 */
  private waiting: Said[] = [];
  private closed = false;
  private killed = false;

  constructor(
    private readonly opening: CodexOpening,
    private readonly onLine: (line: string) => void,
  ) {
    this.child = opening.talk((line) => this.hear(line));
    this.exited = this.watch(this.child);
    this.ask('initialize', { clientInfo: { name: 'moida', version: '1' } }, () => {
      this.child.write({ method: 'initialized' });
      if (opening.resume) this.resume(opening.resume);
      else this.fresh();
    });
  }

  get open(): boolean {
    return !this.closed;
  }

  get stderrTail(): string {
    return this.child.stderrTail;
  }

  /** 도중에 온 말. uuid는 AI가 읽을 때 client_id로 되돌아온다 */
  say(text: string, uuid: string, photos: readonly string[] = []): void {
    if (this.closed) return;
    this.waiting.push({ text, uuid, photos });
    this.give();
  }

  endInput(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.turn === null && !this.starting) this.leave();
  }

  async kill(): Promise<void> {
    this.killed = true;
    this.closed = true;
    await this.child.kill();
    await this.exited;
  }

  /** 새 대화. sandbox · 승인 · 모델은 config.toml의 값 그대로 (여기서 다시 주지 않는다) */
  private fresh(): void {
    const { cwd, keep, prompt } = this.opening;
    this.thread = '';
    this.lines = CodexLines.fresh();
    this.ask('thread/start', { cwd, ephemeral: !keep }, (result) => this.opened(result, prompt));
  }

  private resume(resume: CodexResume): void {
    const { cwd } = this.opening;
    const { thread: threadId, prompt, sandbox } = resume;
    // 앞 실행까지의 토큰 합이 답보다 먼저 올 수 있어 미리 듣는다
    this.thread = threadId;
    this.lines = CodexLines.resuming();
    const refused = () => this.fresh();
    const reopen = (listed: readonly Json[]) => {
      const mine = (m: Json) =>
        resume.model === '' ? m.flag('isDefault') : m.text('model') === resume.model;
      const known = listed.find(mine);
      const model = resume.model || known?.text('model');
      if (!model) return refused();
      const effort = resume.effort || known?.text('defaultReasoningEffort');
      const config = effort ? { config: { model_reasoning_effort: effort } } : {};
      const own = { sandbox, approvalPolicy: 'never', model, ...config };
      const params = { threadId, cwd, excludeTurns: true, ...own };
      const then = (result: Json) => {
        this.resumed = true;
        this.opened(result, prompt);
      };
      this.ask(resume.fork ? 'thread/fork' : 'thread/resume', params, then, refused);
    };
    const list = (result: Json) => reopen(result.list('data'));
    this.ask('model/list', { includeHidden: true }, list, () => reopen([]));
  }

  /** 대화가 열렸다: 첫 지시를 준다 */
  private opened(result: Json, prompt: string): void {
    this.thread = result.child('thread').text('id');
    this.model = result.text('model');
    this.begin({ text: prompt, uuid: randomUUID(), photos: this.opening.photos });
  }

  /** 끝날 때까지. 첫 차례도 시작하지 못하고 끝났으면 codex exec로 다시 띄워 그 끝을 */
  private async watch(child: AiProcess): Promise<ChildExit> {
    const late = setTimeout(() => void (this.began || child.kill()), CodexTalk.START_MS).unref();
    const exit = await child.exited;
    clearTimeout(late);
    if (!this.began && !this.killed && exit.spawnError === null) {
      this.closed = true;
      this.child = this.opening.exec();
      return this.child.exited;
    }
    // 차례를 다 끝내고 닫았으면 어떻게 꺼졌든 잘 끝난 것, 도는 중에 꺼졌으면 코드가 0이어도 실패다
    const busy = this.turn !== null || this.starting;
    if (this.closed && !busy && !this.killed) return new ChildExit(0, null, null);
    return exit.code === 0 && busy ? new ChildExit(1, null, null) : exit;
  }

  /** 출력 한 줄: 물은 것의 답 · Codex의 물음 · 알림 */
  private hear(line: string): void {
    const message = Json.parse(line);
    if (message === null) return;
    const method = message.text('method');
    const id = message.field('id');
    if (method === '') this.answered(Number(id), message);
    else if (id !== undefined) this.child.write({ id, error: CodexTalk.REFUSED });
    else this.noted(method, message.child('params'));
  }

  /** 이 대화의 알림만. Codex가 띄운 하위 에이전트의 대화도 같은 통로로 온다 (codex exec도 적지 않는다) */
  private noted(method: string, params: Json): void {
    if ((params.optionalText('threadId') ?? this.thread) !== this.thread) return;
    if (method === 'turn/started') this.started(params.child('turn').text('id'));
    const ended = method === 'turn/completed';
    if (ended) this.turn = null;
    const read = this.lines.of(method, params);
    if (read !== null) this.tell(read);
    if (ended && this.closed) this.leave();
    else if (ended) this.give();
  }

  private started(turn: string): void {
    if (!this.began) {
      const { thread, model, resumed } = this;
      this.tell({ type: 'thread.started', thread_id: thread, model, resumed });
    }
    this.began = true;
    this.starting = false;
    this.turn = turn;
    this.give();
  }

  /** 기다리는 말을 준다: 도는 차례에 끼우거나, 차례가 끝났으면 새 차례로 */
  private give(): void {
    if (this.closed || !this.began || this.starting) return;
    if (this.turn === null) {
      const next = this.waiting.shift();
      if (next) this.begin(next);
      return;
    }
    for (const said of this.waiting.splice(0)) this.steer(said, this.turn);
  }

  private steer(said: Said, turn: string): void {
    const params = {
      threadId: this.thread,
      expectedTurnId: turn,
      input: CodexTalk.input(said),
      clientUserMessageId: said.uuid,
    };
    // 거절되면(그 차례가 막 끝났다) 끝났다는 알림이 온 뒤 새 차례로 준다
    this.ask('turn/steer', params, null, () => {
      this.waiting.push(said);
      if (this.turn !== turn) this.give();
    });
  }

  private begin(said: Said): void {
    this.starting = true;
    const params = {
      threadId: this.thread,
      input: CodexTalk.input(said),
      clientUserMessageId: said.uuid,
    };
    this.ask('turn/start', params, null, () => {
      this.starting = false;
      if (!this.began) void this.child.kill();
      else if (this.closed) this.leave();
    });
  }

  private static input(said: Said): readonly object[] {
    const photos = said.photos.map((path) => ({ type: 'localImage', path }));
    return [{ type: 'text', text: AiMask.hide(said.text) }, ...photos];
  }

  /** 물음 하나. 거절을 따로 다루지 않으면(시작하는 물음) 끄고 codex exec로 */
  private ask(
    method: string,
    params: object,
    then: ((result: Json) => void) | null,
    refused: () => void = () => void this.child.kill(),
  ): void {
    this.asked += 1;
    this.answers.set(this.asked, (answer) => {
      if (answer.field('error') !== undefined) refused();
      else then?.(answer.child('result'));
    });
    this.child.write({ id: this.asked, method, params });
  }

  private answered(id: number, answer: Json): void {
    const take = this.answers.get(id);
    this.answers.delete(id);
    take?.(answer);
  }

  private tell(line: object): void {
    this.onLine(JSON.stringify(line));
  }

  /** 입력을 닫는다. 붙은 MCP 서버가 붙들어 끝나지 않으면 끈다 */
  private leave(): void {
    const { child } = this;
    child.endInput();
    setTimeout(() => void child.kill(), CodexTalk.LEAVE_MS).unref();
  }
}
