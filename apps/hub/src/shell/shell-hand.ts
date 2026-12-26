import { spawn } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { FilePaths } from '../files/file-paths';
import {
  type Condition,
  type ConfirmDetail,
  type HandDriver,
  HandError,
  type Verb,
  type VerbContext,
} from '../hands';
import { killTree, OWN_GROUP } from '../process-tree';
import { SecretMask } from '../secret-mask';
import { quietEnv } from './shell-env';
import { ShellOutput } from './shell-output';
import { ShellPolicy } from './shell-policy';
import { ShellProcs } from './shell-procs';
import { ShellSafe } from './shell-safe';
import { ShellView, type ViewRun } from './shell-view';

// 셸 손 (H3, docs/허브.md 8f장). 동작은 run 하나: argv 배열을 셸 없이 execFile처럼 돌린다 (끼워 넣기 없음).
// 대상은 cwd(권한 준 폴더 안). 모드는 명령에 따라: ShellView에 적은 보기 명령이면 read, 아니면 write.
// 아는 명령(ShellSafe)이 아니면 그 컴퓨터의 사람에게 먼저 묻고(확인 창에 명령 전체), sudo 같은 것은 막는다.
// 출력은 앞 8KB + 뒤 24KB에 비밀을 가려 돌려준다. 종료 코드가 0이 아니면 그 출력과 함께 exit_nonzero
// 오래 도는 명령(H3b): start로 띄워 두고 peek로 출력을 보고 stop으로 끈다 (ShellProcs). start는 run과 같은 검사를 거친다

type Args = Readonly<Record<string, unknown>>;

const TIMEOUT_DEFAULT = 60;
const TIMEOUT_MAX = 600;
/** 멈추라고 한 뒤 억지로 끄기까지 */
const KILL_MS = 5000;
const ARGV_MAX = 100;
const ARG_MAX = 4000;
const STDIN_MAX = 32_768;
const DESCRIBE_MAX = 200;
/** 결과에 싣는, 넘기지 않은 환경 변수의 이름 */
const WITHHELD_MAX = 20;

export class ShellHand implements HandDriver {
  readonly name = 'shell' as const;
  readonly verbs: Readonly<Record<string, Verb>>;
  private lastOut = '';
  private lastExit: number | null = null;
  private lastLine = '';

  constructor(
    private readonly paths = new FilePaths(),
    private readonly mask = new SecretMask(),
    readonly procs: ShellProcs = new ShellProcs(mask),
    private readonly view = new ShellView(),
  ) {
    const known = (mode: 'read' | 'write', run: (id: unknown, args: Args) => unknown): Verb => ({
      mode,
      ownerOnly: true,
      target: (args) => this.procs.cwdOf(args.proc_id),
      confirm: () => false,
      run: async (args, ctx) => {
        const cwd = this.procs.cwdOf(args.proc_id);
        if (!cwd) throw new HandError('no_proc', `그런 명령이 없어요: ${String(args.proc_id)}`);
        if (!ctx.allows(cwd, mode, 'shell'))
          throw new HandError('out_of_scope', `권한 밖이에요: ${cwd}`);
        return run(args.proc_id, args);
      },
    });
    this.verbs = {
      run: {
        mode: 'write',
        modeOf: (args) => (ShellView.of(ShellHand.argv(args, false)) ? 'read' : 'write'),
        target: (args) => this.paths.target(args.cwd),
        confirm: ShellHand.asks,
        describe: (args) => this.describe('명령 실행', args),
        detail: (args) => this.detail('명령 실행', args),
        run: (args, ctx) => this.run(args, ctx),
      },
      start: {
        mode: 'write',
        ownerOnly: true,
        target: (args) => this.paths.target(args.cwd),
        confirm: ShellHand.asks,
        describe: (args) => this.describe('오래 도는 명령', args),
        detail: (args) => this.detail('오래 도는 명령', args),
        run: (args, ctx) => this.start(args, ctx),
      },
      peek: known('read', (id, args) => this.procs.peek(id, args.since)),
      stop: known('write', (id) => this.procs.stop(id)),
    };
  }

  /** 아는 명령이 아니면 묻는다. 돌리지 않을 명령은 묻지 않고 run에서 secure로 끝낸다 */
  private static asks(this: void, args: Args): boolean {
    const argv = ShellHand.argv(args, false);
    if (argv.length === 0 || ShellPolicy.blocked(argv) !== null) return false;
    if (args.outside === true) return true;
    return ShellSafe.asks(argv, typeof args.cwd === 'string' ? args.cwd : '/');
  }

  /** 서버에도 가는 짧은 한 줄. 잘렸으면 표시한다 */
  private describe(title: string, args: Args): string {
    const how = args.outside === true ? `${title} (토큰 · 키 포함)` : title;
    const line = this.mask.hide(`${how}: ${ShellPolicy.line(ShellHand.argv(args, false))}`);
    return line.length > DESCRIBE_MAX ? `${line.slice(0, DESCRIBE_MAX - 1)}…` : line;
  }

  /** 확인 창에만 보이는 전체: 자르지 않은 명령과 표준 입력 */
  private detail(title: string, args: Args): ConfirmDetail {
    const show = (text: string) => ShellPolicy.visible(this.mask.hide(text));
    const stdin = typeof args.stdin === 'string' && title === '명령 실행' ? args.stdin : '';
    // 여러 줄 코드는 줄을 나눠 보인다 (\n 표시는 남긴다: 인자 안의 줄바꿈인지 알 수 있게)
    const line = ShellPolicy.line(ShellHand.argv(args, false)).replace(
      /(?<=(?<!\\)(?:\\\\)*)\\n/g,
      '\\n\n',
    );
    const fields = [{ label: '명령', value: show(line) }];
    if (stdin) fields.push({ label: '입력', value: show(stdin) });
    if (args.outside === true)
      fields.push({ label: '환경 변수', value: '이 컴퓨터의 토큰 · 키도 함께 넘겨요' });
    return { title, fields };
  }

  async matches(cond: Condition): Promise<boolean> {
    if (cond.text === undefined && cond.event === undefined) return false;
    if (cond.event !== undefined && !(cond.event === 'exit0' && this.lastExit === 0)) return false;
    return cond.text === undefined || this.lastOut.includes(cond.text);
  }

  async glance(): Promise<string> {
    if (!this.lastLine) return '아직 돌린 명령이 없어요';
    return `마지막 명령: ${this.lastLine} → 종료 코드 ${this.lastExit}\n${this.lastOut.slice(-1500)}`;
  }

  settle(): void {
    this.lastOut = '';
    this.lastExit = null;
    this.lastLine = '';
  }

  private async run(args: Args, ctx: VerbContext): Promise<unknown> {
    const argv = ShellHand.argv(args, true);
    const refused = ShellPolicy.blocked(argv);
    if (refused) throw new HandError('secure', refused);
    const view = ShellView.of(argv);
    const cwd = await this.paths.check(args.cwd, ctx, view ? 'read' : 'write', 'shell');
    if (!(await stat(cwd).catch(() => null))?.isDirectory())
      throw new HandError('not_found', `cwd 폴더가 없어요: ${cwd}`);
    const seconds = Math.min(
      Math.max(Number(args.timeout ?? TIMEOUT_DEFAULT) || TIMEOUT_DEFAULT, 1),
      TIMEOUT_MAX,
    );
    const stdin = typeof args.stdin === 'string' ? args.stdin : null;
    if (stdin !== null && Buffer.byteLength(stdin) > STDIN_MAX)
      throw new HandError('too_large', `stdin은 ${STDIN_MAX}바이트까지예요`);
    // 읽기 권한뿐이면 경로를 보고 조인 명령으로. 쓰기 권한이 있으면 적힌 그대로
    const tight = view !== null && !ctx.allows(cwd, 'write', 'shell');
    const plain = tight
      ? await this.view.safe(argv, view, cwd, ctx)
      : { argv, cwd, env: process.env };
    const quiet = ctx.confirmed ? null : quietEnv(argv, plain.env);
    const run = { ...plain, env: quiet?.env ?? plain.env };
    const line = this.mask.hide(ShellPolicy.line(argv));
    const started = Date.now();
    const done = await ShellHand.spawn(run, seconds, stdin, ctx.signal);
    const result = {
      command: line,
      cwd: run.cwd,
      exit: done.exit,
      ms: Date.now() - started,
      out: this.mask.hide(done.out),
      err: this.mask.hide(done.err),
    };
    this.lastLine = line;
    this.lastExit = done.exit;
    this.lastOut = `${result.out}\n${result.err}`;
    if (done.missing)
      throw new HandError('no_hand', `${ShellPolicy.program(argv)} 프로그램이 없어요`, result);
    if (done.timedOut)
      throw new HandError('timeout', `${seconds}초가 지나 멈췄어요: ${line}`, result);
    if (done.exit !== 0)
      throw new HandError('exit_nonzero', `종료 코드 ${done.exit}: ${result.err.slice(-300)}`, {
        ...result,
        ...(quiet?.withheld.length ? { withheld: quiet.withheld.slice(0, WITHHELD_MAX) } : {}),
      });
    return result;
  }

  private async start(args: Args, ctx: VerbContext): Promise<unknown> {
    const argv = ShellHand.argv(args, true);
    const refused = ShellPolicy.blocked(argv);
    if (refused) throw new HandError('secure', refused);
    const cwd = await this.paths.check(args.cwd, ctx, 'write', 'shell');
    if (!(await stat(cwd).catch(() => null))?.isDirectory())
      throw new HandError('not_found', `cwd 폴더가 없어요: ${cwd}`);
    const line = this.mask.hide(ShellPolicy.line(argv));
    const name =
      typeof args.name === 'string' && args.name.trim()
        ? args.name.trim()
        : ShellPolicy.program(argv);
    const quiet = ctx.confirmed ? null : quietEnv(argv, process.env);
    const env = quiet?.env ?? process.env;
    const proc = this.procs.start(argv, cwd, this.mask.hide(name), line, env);
    this.lastLine = line;
    const withheld = quiet?.withheld.slice(0, WITHHELD_MAX) ?? [];
    return {
      procId: proc.id,
      name: proc.name,
      command: proc.command,
      cwd,
      ...(withheld.length ? { withheld } : {}),
    };
  }

  /** 프로세스 하나. 셸 없이, 입력은 stdin이 있을 때만, 시간이 지나거나 멈추면 자식까지 함께 끈다 */
  private static spawn(
    { argv, cwd, env }: ViewRun,
    seconds: number,
    stdin: string | null,
    signal: AbortSignal,
  ): Promise<{
    exit: number | null;
    out: string;
    err: string;
    timedOut: boolean;
    missing: boolean;
  }> {
    return new Promise((resolve, reject) => {
      const out = new ShellOutput();
      const err = new ShellOutput();
      let timedOut = false;
      let missing = false;
      const child = spawn(argv[0] as string, argv.slice(1), {
        cwd,
        shell: false,
        windowsHide: true,
        detached: OWN_GROUP,
        stdio: [stdin === null ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        env: { ...env, GIT_TERMINAL_PROMPT: '0', NO_COLOR: '1', MOIDA_BY_MODA: '1' },
      });
      let hard: NodeJS.Timeout | null = null;
      const finish = (code: number | null) => {
        clearTimeout(timer);
        signal.removeEventListener('abort', stop);
        resolve({ exit: code, out: out.text(), err: err.text(), timedOut, missing });
      };
      const stop = () => {
        killTree(child, 'SIGTERM');
        // 끄기를 무시한 자식까지. 무리를 벗어난 자식이 출력을 쥐고 있어도 더 기다리지 않는다
        hard ??= setTimeout(() => {
          hard = null;
          killTree(child, 'SIGKILL');
          setTimeout(() => finish(child.exitCode), 1000);
        }, KILL_MS);
      };
      const timer = setTimeout(() => {
        timedOut = true;
        stop();
      }, seconds * 1000);
      signal.addEventListener('abort', stop, { once: true });
      child.stdout?.on('data', (c: Buffer) => out.push(c));
      child.stderr?.on('data', (c: Buffer) => err.push(c));
      if (stdin !== null) child.stdin?.end(stdin);
      child.on('error', (e: NodeJS.ErrnoException) => {
        if (e.code === 'ENOENT') missing = true;
        else reject(e);
      });
      child.on('close', (code) => {
        if (hard) {
          clearTimeout(hard);
          killTree(child, 'SIGKILL');
        }
        finish(code);
      });
    });
  }

  /** argv: 글자 배열 1~100개, 인자마다 4000자. strict가 아니면 모양이 틀려도 빈 배열로 (모드 · 확인을 볼 때) */
  private static argv(args: Args, strict: boolean): string[] {
    const raw = args.argv;
    const ok =
      Array.isArray(raw) &&
      raw.length > 0 &&
      raw.length <= ARGV_MAX &&
      raw.every((a) => typeof a === 'string' && a.length <= ARG_MAX) &&
      (raw[0] as string).trim() !== '';
    if (ok) return raw as string[];
    if (strict)
      throw new HandError(
        'not_found',
        `argv는 글자 배열이어야 해요 (["git", "status"], ${ARGV_MAX}개까지)`,
      );
    return [];
  }
}
