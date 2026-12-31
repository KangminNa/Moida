import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import type { Writable } from 'node:stream';
import type { AgentUser } from './agent-user';
import { AiMask } from './ai-mask';
import { CliCommand } from './cli-command';

/** AI CLI가 끝난 모습 */
export class ChildExit {
  constructor(
    readonly code: number | null,
    readonly signal: string | null,
    /** 실행 자체를 못 함 (파일이 없음 등) */
    readonly spawnError: string | null,
  ) {}

  /** 실행하지 못한 까닭. ENOENT는 이 컴퓨터에서 CLI를 찾지 못한 것 (깔지 않았거나, 깐 뒤 앱을 다시 켜지 않음) */
  static spawnFailure(error: string, bin: string): string {
    const why = error.includes('ENOENT')
      ? `이 컴퓨터에서 ${bin}을 찾지 못했어요. 설치한 뒤 Moida 앱을 다시 켜 주세요 (${error})`
      : error;
    return `AI CLI를 실행하지 못했어요: ${why}`;
  }
}

/** 띄운 AI CLI에 하는 일 (JobRun · RunInbox가 쓴다) */
export interface AiChild {
  /** 끝나고 출력을 다 읽은 뒤 풀린다 */
  readonly exited: Promise<ChildExit>;
  /** 도중에 온 말을 받는가 */
  readonly open: boolean;
  /** 표준 오류의 끝부분 */
  readonly stderrTail: string;
  /** 사람의 말 하나. uuid는 AI가 읽을 때 AiStream.takeRead로 되돌아온다. photos: 함께 붙일 사진의 절대 경로 (Codex) */
  say(text: string, uuid: string, photos?: readonly string[]): void;
  /** 더 줄 말이 없다: 하던 차례를 끝내면 CLI가 끝난다 */
  endInput(): void;
  kill(): Promise<void>;
}

// AI CLI 프로세스 하나. 터미널의 Ctrl-C가 곧바로 닿지 않고 손자까지 함께 끝낼 수 있게 자기 프로세스 그룹에서 띄운다.
// open이면 표준 입력을 열어 둔다 (이어서 말하기, 2026-12-29): 지시도 뒤에 온 말도 stream-json 한 줄씩. endInput으로 닫아야 CLI가 끝난다.
// 지시는 표준 입력으로 준다: 인자로 주면 '-'로 시작하는 글이 옵션으로 읽힐 수 있고 ps에 보인다.
export class AiProcess implements AiChild {
  private static readonly KILL_GRACE_MS = 3_000;
  /** 끝난 뒤 손자가 출력을 쥐고 있어도 이만큼만 기다린다 */
  private static readonly DRAIN_MS = 2_000;
  private static readonly STDERR_MAX = 2_000;
  private static readonly WINDOWS = process.platform === 'win32';

  readonly exited: Promise<ChildExit>;
  private stderr = '';
  private readonly pid: number | undefined;
  private readonly input: Writable;

  constructor(
    bin: string,
    args: readonly string[],
    cwd: string,
    env: Readonly<Record<string, string>>,
    /** 표준 입력으로 줄 지시. null이면 입력을 열어 두고 부르는 쪽이 write로 쓴다 (CodexTalk) */
    prompt: string | null,
    onLine: (line: string) => void,
    /** 코드 러너 칸이면 AI를 돌릴 사용자 (agent). 아니면 러너와 같은 사용자 */
    user: AgentUser | null = null,
    /** 표준 입력을 열어 두고 도중에 온 말을 받는다 */
    private listening = false,
  ) {
    // agent로 띄울 때는 /에서 사용자를 바꾼 뒤 agent가 cwd로 옮긴다 (AgentUser.launch: 러너는 agent의 폴더에 들어가지 못한다)
    // 내 사용자로 띄울 때는 이름을 실제 명령으로 바꾼다 (Windows의 .cmd 심, GUI 앱의 짧은 PATH. CliCommand)
    // 일의 HOME은 빈 폴더라 찾을 때는 사람의 집 폴더를 본다 (~/.local/bin)
    const { HOME } = process.env;
    const cli = user ? null : CliCommand.find(bin, { ...process.env, ...env, HOME });
    const run = user
      ? user.launch(bin, args, cwd)
      : cli
        ? { bin: cli.bin, args: cli.args(args), options: { cwd } }
        : { bin, args: [...args], options: { cwd } };
    const child = spawn(run.bin, run.args, {
      ...run.options,
      env: cli ? { ...env, PATH: cli.pathFor(env.PATH) } : env,
      // Windows에는 프로세스 그룹이 없다: 따로 떼면 콘솔 창만 생긴다. 끝낼 때는 taskkill /T로 나무째
      detached: !AiProcess.WINDOWS,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    this.pid = child.pid;
    child.stdin.on('error', () => {});
    this.input = child.stdin;
    if (prompt === null) this.listening = true;
    else if (listening) this.say(prompt, randomUUID());
    else this.input.end(AiMask.hide(prompt));
    createInterface({ input: child.stdout, crlfDelay: Number.POSITIVE_INFINITY }).on(
      'line',
      onLine,
    );
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      this.stderr = (this.stderr + chunk).slice(-AiProcess.STDERR_MAX);
    });
    this.exited = new Promise((resolve) => {
      let ended: ChildExit | null = null;
      const finish = () => {
        if (ended === null) return;
        this.signal('SIGKILL');
        resolve(ended);
      };
      child.once('error', (error) => {
        ended ??= new ChildExit(null, null, error.message);
        finish();
      });
      child.once('exit', (code, signal) => {
        ended = new ChildExit(code, signal, null);
        setTimeout(finish, AiProcess.DRAIN_MS).unref();
      });
      child.once('close', finish);
    });
  }

  get open(): boolean {
    return this.listening;
  }

  /** 사람의 말 한 줄 (stream-json). uuid는 CLI가 읽을 때 되돌려 알린다 */
  say(text: string, uuid: string): void {
    this.write({ type: 'user', uuid, message: { role: 'user', content: AiMask.hide(text) } });
  }

  /** 열어 둔 입력에 JSON 한 줄 */
  write(line: object): void {
    if (this.listening) this.input.write(`${JSON.stringify(line)}\n`);
  }

  /** 입력을 닫는다: 하던 차례를 끝내면 CLI가 끝난다 */
  endInput(): void {
    if (this.listening) this.input.end();
    this.listening = false;
  }

  get stderrTail(): string {
    return this.stderr.trim();
  }

  /** 그룹 전체를 끝낸다. SIGTERM을 주고 듣지 않으면 SIGKILL */
  async kill(): Promise<void> {
    this.signal('SIGTERM');
    const timer = setTimeout(() => this.signal('SIGKILL'), AiProcess.KILL_GRACE_MS);
    await this.exited;
    clearTimeout(timer);
  }

  /** 이미 끝났으면 조용히 넘어간다 */
  private signal(name: NodeJS.Signals): void {
    if (this.pid === undefined) return;
    if (AiProcess.WINDOWS) {
      spawn('taskkill', ['/pid', String(this.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      }).on('error', () => {});
      return;
    }
    try {
      process.kill(-this.pid, name);
    } catch {
      // 그룹이 이미 없다
    }
  }
}
