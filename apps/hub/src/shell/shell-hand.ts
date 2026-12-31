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
import type { LiveDesk } from '../live/live-desk';
import { SecretMask } from '../secret-mask';
import type { PageShots } from '../shot/page-shots';
import { type FencedRun, type Fencing, NO_FENCE } from './fence';
import { fenceBlocked } from './fence-blocked';
import { quietEnv } from './shell-env';
import { type Decision, ShellGate, type Where } from './shell-gate';
import { ShellPolicy } from './shell-policy';
import { type ProcInfo, ShellProcs } from './shell-procs';
import { ShellSafe } from './shell-safe';
import { spawnOnce } from './shell-spawn';
import { ShellView } from './shell-view';

// 셸 손 (H3, docs/허브.md 8f장). 동작은 run 하나: argv 배열을 셸 없이 execFile처럼 돌린다 (끼워 넣기 없음).
// 대상은 cwd(권한 준 폴더 안). 모드는 명령에 따라: ShellView에 적은 보기 명령이면 read, 아니면 write.
// 아는 명령(ShellSafe)이 아니면 그 컴퓨터의 사람에게 먼저 묻고(확인 창에 명령 전체), sudo 같은 것은 막는다.
// 출력은 앞 8KB + 뒤 24KB에 비밀을 가려 돌려준다. 종료 코드가 0이 아니면 그 출력과 함께 exit_nonzero
// 오래 도는 명령(H3b): start로 띄워 두고 peek로 출력을 보고 stop으로 끈다 (ShellProcs). start는 run과 같은 검사를 거친다

type Args = Readonly<Record<string, unknown>>;

const TIMEOUT_DEFAULT = 60;
const TIMEOUT_MAX = 600;
const ARGV_MAX = 100;
const ARG_MAX = 4000;
const STDIN_MAX = 32_768;
const DESCRIBE_MAX = 200;
/** 결과에 싣는, 넘기지 않은 환경 변수의 이름 */
const WITHHELD_MAX = 20;

export class ShellHand implements HandDriver {
  readonly name = 'shell' as const;
  readonly verbs: Readonly<Record<string, Verb>>;
  /** 스크립트마다 마지막 명령 (expect · glance) */
  private readonly last = new Map<string, { line: string; exit: number | null; out: string }>();
  private readonly gate: ShellGate;
  /** 아는 명령인데 물은 까닭 (확인 창) */
  private readonly reasons = new WeakMap<Args, string>();

  constructor(
    private readonly paths = new FilePaths(),
    private readonly mask = new SecretMask(),
    readonly procs: ShellProcs = new ShellProcs(mask),
    private readonly view = new ShellView(),
    private readonly fence: Fencing = NO_FENCE,
    shots: Pick<PageShots, 'take'> | null = null,
    live: Pick<LiveDesk, 'use' | 'review'> | null = null,
  ) {
    this.gate = new ShellGate(fence);
    const known = (
      mode: 'read' | 'write',
      run: (id: unknown, args: Args, ctx: VerbContext) => unknown,
    ): Verb => ({
      mode,
      ownerOnly: true,
      target: (args) => this.procs.cwdOf(args.proc_id),
      confirm: () => false,
      run: async (args, ctx) => {
        const cwd = this.procs.cwdOf(args.proc_id);
        if (!cwd) throw new HandError('no_proc', `그런 명령이 없어요: ${String(args.proc_id)}`);
        if (!ctx.allows(cwd, mode, 'shell'))
          throw new HandError('out_of_scope', `권한 밖이에요: ${cwd}`);
        return run(args.proc_id, args, ctx);
      },
    });
    this.verbs = {
      run: {
        mode: 'write',
        modeOf: (args) => (ShellView.of(ShellHand.argv(args, false)) ? 'read' : 'write'),
        target: (args) => this.paths.target(args.cwd),
        confirm: (args, at) => this.asks('run', args, at),
        describe: (args) => this.describe('명령 실행', args),
        detail: (args) => this.detail('명령 실행', args),
        run: (args, ctx) => this.run(args, ctx),
      },
      start: {
        mode: 'write',
        ownerOnly: true,
        target: (args) => this.paths.target(args.cwd),
        confirm: (args, at) => this.asks('start', args, at),
        describe: (args) => this.describe('오래 도는 명령', args),
        detail: (args) => this.detail('오래 도는 명령', args),
        run: (args, ctx) => this.start(args, ctx),
      },
      peek: known('read', (id, args) => this.procs.peek(id, args.since)),
      stop: known('write', (id) => this.procs.stop(id)),
      ...(shots ? { shot: known('read', (_, args, ctx) => shots.take(args, ctx)) } : {}),
      ...(live
        ? {
            page: known('write', (_, args, ctx) => live.use(args, ctx)),
            problems: known('write', (_, args, ctx) => live.review(args, ctx)),
          }
        : {}),
    };
  }

  /**
   * 아는 명령이 아니거나, 아는 명령인데 격리할 수 없으면 묻는다. 돌리지 않을 명령 · 권한 밖은 묻지 않고 run이 끝낸다.
   * 까닭은 확인 창에 보이게 이 인자에 적어 둔다
   */
  private async asks(verb: 'run' | 'start', args: Args, at?: Where): Promise<boolean> {
    const argv = ShellHand.argv(args, false);
    if (argv.length === 0 || ShellPolicy.blocked(argv) !== null) return false;
    if (args.outside === true) return true;
    const cwd = this.paths.target(args.cwd);
    if (!cwd || !at) return ShellSafe.asks(argv, cwd ?? '/');
    const real = await FilePaths.real(cwd).catch(() => cwd);
    // 읽기 권한뿐이면 보기 명령만 되고, 그 길은 따로 조인다
    if (!at.allows(real, 'write', 'shell')) return ShellSafe.asks(argv, real);
    const decision = await this.gate.decide(argv, real, verb, at);
    if (decision.why) this.reasons.set(args, decision.why);
    return decision.how === 'ask';
  }

  /** 서버에도 가는 짧은 한 줄. 잘렸으면 표시한다 */
  private describe(title: string, args: Args): string {
    const how = args.outside === true ? `${title} (토큰 · 키 포함)` : title;
    const line = this.mask.hide(`${how}: ${ShellPolicy.line(ShellHand.argv(args, false))}`);
    return line.length > DESCRIBE_MAX ? `${line.slice(0, DESCRIBE_MAX - 1)}…` : line;
  }

  /**
   * 확인 창에만 보이는 전체: 자르지 않은 명령과 표준 입력. 비밀값도 가리지 않는다: 이 컴퓨터를 떠나지 않는 글이고,
   * 가리면 비밀값처럼 꾸민 자리 뒤에 명령을 숨겨 사람이 보지 못한 채 진행할 수 있다
   */
  private detail(title: string, args: Args): ConfirmDetail {
    const stdin = typeof args.stdin === 'string' && title === '명령 실행' ? args.stdin : '';
    // 여러 줄 코드는 줄을 나눠 보인다 (\n 표시는 남긴다: 인자 안의 줄바꿈인지 알 수 있게)
    const line = ShellPolicy.line(ShellHand.argv(args, false)).replace(
      /(?<=(?<!\\)(?:\\\\)*)\\n/g,
      '\\n\n',
    );
    const fields = [{ label: '명령', value: ShellPolicy.visible(line) }];
    if (stdin) fields.push({ label: '입력', value: ShellPolicy.visible(stdin) });
    if (args.outside === true)
      fields.push({ label: '환경 변수', value: '이 컴퓨터의 토큰 · 키도 함께 넘겨요' });
    const why = this.reasons.get(args);
    if (why) fields.push({ label: '묻는 까닭', value: why });
    return { title, fields };
  }

  async matches(cond: Condition, _signal: AbortSignal, scriptId: string): Promise<boolean> {
    if (cond.text === undefined && cond.event === undefined) return false;
    const last = this.last.get(scriptId);
    if (cond.event !== undefined && !(cond.event === 'exit0' && last?.exit === 0)) return false;
    return cond.text === undefined || (last?.out ?? '').includes(cond.text);
  }

  async glance(_signal: AbortSignal, scriptId: string): Promise<string> {
    const last = this.last.get(scriptId);
    if (!last) return '아직 돌린 명령이 없어요';
    return `마지막 명령: ${last.line} → 종료 코드 ${last.exit}\n${last.out.slice(-1500)}`;
  }

  settle(scriptId: string): void {
    this.last.delete(scriptId);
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
    const go = tight ? null : await this.pass('run', args, argv, cwd, ctx);
    const quiet = go?.free ? null : quietEnv(argv, plain.env);
    const env = quiet?.env ?? plain.env;
    const line = this.mask.hide(ShellPolicy.line(argv));
    const started = Date.now();
    const fenced = await this.fenced(go, argv, cwd, env);
    const run = { ...plain, env, ...(fenced ? { argv: fenced.argv, env: fenced.env } : {}) };
    const at = fenced ? (go?.decision.cwd ?? cwd) : run.cwd;
    let made: readonly string[] = [];
    const done = await spawnOnce({ ...run, cwd: at }, seconds, stdin, ctx.signal).finally(() => {
      made = fenced?.done() ?? [];
    });
    const result = {
      command: line,
      cwd: at,
      exit: done.exit,
      ms: Date.now() - started,
      out: this.mask.hide(done.out),
      err: this.mask.hide(done.err),
      ...(fenced ? { fenced: true } : {}),
      // 막지 못한 채 생긴 도구 설정 · 하위 저장소: 다음에 그대로 도는 것이라 봐야 한다
      ...(made.length ? { touched: made.slice(0, 10) } : {}),
    };
    const out = `${result.out}\n${result.err}`;
    this.last.set(ctx.scriptId, { line, exit: done.exit, out });
    const gone = fenced && done.exit === 127 && /(command not found|: not found)/.test(done.err);
    if (done.missing || gone)
      throw new HandError('no_hand', `${ShellPolicy.program(argv)} 프로그램이 없어요`, result);
    if (done.timedOut)
      throw new HandError('timeout', `${seconds}초가 지나 멈췄어요: ${line}`, result);
    const blocked = fenced ? fenceBlocked(out) : [];
    const hint = blocked.length ? '격리가 막았을 수 있어요 (blocked). ' : '';
    if (done.exit !== 0)
      throw new HandError(
        'exit_nonzero',
        `${hint}종료 코드 ${done.exit}: ${result.err.slice(-300)}`,
        {
          ...result,
          ...(blocked.length ? { blocked } : {}),
          ...(quiet?.withheld.length ? { withheld: quiet.withheld.slice(0, WITHHELD_MAX) } : {}),
        },
      );
    return result;
  }

  /**
   * 확인을 지난 명령을 어떻게 돌릴까. free면 사람의 환경 그대로 (모르는 명령 · 밖에서 돌리기를 허락했다).
   * 물은 뒤에 사정이 바뀌어(격리가 꺼짐 · 폴더가 달라짐) 이제 물어야 하면 여기서 묻는다
   */
  private async pass(
    verb: 'run' | 'start',
    args: Args,
    argv: readonly string[],
    cwd: string,
    ctx: VerbContext,
  ): Promise<{ decision: Decision; free: boolean }> {
    if (args.outside === true && ctx.confirmed) return { decision: ShellGate.OUTSIDE, free: true };
    const decision = await this.gate.decide(argv, cwd, verb, ctx);
    if (decision.how !== 'ask') return { decision, free: false };
    if (decision.why && !ctx.confirmed) {
      const line = `${this.describe('명령 실행', args)}\n${decision.why}`;
      this.reasons.set(args, decision.why);
      if (!(await ctx.ask(line, this.detail('명령 실행', args))))
        throw new HandError('declined', `거절했어요: ${ShellPolicy.program(argv)}`);
    }
    this.gate.allowed(decision);
    // 격리하지 못해 물은 것에는 토큰을 넘긴다고 적지 않았다
    return { decision, free: ctx.confirmed === true && decision.why === null };
  }

  private fenced(
    go: { readonly decision: Decision } | null,
    argv: readonly string[],
    cwd: string,
    env: NodeJS.ProcessEnv,
  ): Promise<FencedRun> | null {
    const d = go?.decision;
    if (d?.how !== 'fence' || !d.place) return null;
    return this.fence.wrap(d.argv ?? argv, d.cwd ?? cwd, env, d.place);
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
    this.procs.assertRoom();
    const go = await this.pass('start', args, argv, cwd, ctx);
    const quiet = go.free ? null : quietEnv(argv, process.env);
    const env = quiet?.env ?? process.env;
    const fenced = await this.fenced(go, argv, cwd, env);
    const run = fenced ?? { argv, env, done: () => [] };
    let proc: ProcInfo;
    try {
      proc = this.procs.start(run.argv, cwd, this.mask.hide(name), line, run.env, run.done);
    } catch (error) {
      run.done();
      throw error;
    }
    const before = this.last.get(ctx.scriptId) ?? { exit: null, out: '' };
    this.last.set(ctx.scriptId, { ...before, line });
    const withheld = quiet?.withheld.slice(0, WITHHELD_MAX) ?? [];
    return {
      procId: proc.id,
      name: proc.name,
      command: proc.command,
      cwd,
      ...(fenced ? { fenced: true } : {}),
      ...(withheld.length ? { withheld } : {}),
    };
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
