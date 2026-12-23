import { type ChildProcess, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { HandError } from '../hands';
import type { SecretMask } from '../secret-mask';

// 오래 도는 명령 (H3b, docs/허브.md 8i장): 개발 서버 · 빌드 감시처럼 끝나지 않는 명령을 띄워 두고 출력을 들여다본다.
// 허브마다 셋까지, 하나에 4시간까지 돈다. 출력은 마지막 64KB만 들고 있고(위치 next로 이어 읽기), 앱이 꺼지면 모두 끈다.
// 끄기는 SIGTERM, 5초 뒤에도 살아 있으면 SIGKILL. 도는 목록은 서버(state.procs)와 앱 화면에 보인다

const LIMIT = 3;
const HOURS = 4;
const RING = 65_536;
const KILL_MS = 5000;
/** 끝난 명령도 들여다볼 수 있게 이만큼 남긴다 */
const ENDED_KEEP = 10;

export interface ProcInfo {
  readonly id: string;
  readonly name: string;
  readonly command: string;
  readonly startedAt: string;
}

interface Proc extends ProcInfo {
  readonly cwd: string;
  readonly child: ChildProcess;
  /** 지금까지 나온 바이트 수 (next) */
  total: number;
  ring: Buffer;
  exit: number | null;
  running: boolean;
  timer: NodeJS.Timeout;
}

export class ShellProcs {
  private readonly procs = new Map<string, Proc>();
  private listener: (() => void) | null = null;

  constructor(
    private readonly mask: SecretMask,
    private readonly limit = LIMIT,
    private readonly maxMs = HOURS * 3_600_000,
  ) {}

  onChange(fn: () => void): void {
    this.listener = fn;
  }

  /** 도는 명령 (state.procs) */
  list(): ProcInfo[] {
    return [...this.procs.values()]
      .filter((p) => p.running)
      .map(({ id, name, command, startedAt }) => ({ id, name, command, startedAt }));
  }

  cwdOf(id: unknown): string | null {
    return typeof id === 'string' ? (this.procs.get(id)?.cwd ?? null) : null;
  }

  start(argv: readonly string[], cwd: string, name: string, line: string): ProcInfo {
    if (this.list().length >= this.limit)
      throw new HandError('proc_limit', `오래 도는 명령은 ${this.limit}개까지예요. 하나를 끄세요`);
    const child = spawn(argv[0] as string, argv.slice(1), {
      cwd,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', NO_COLOR: '1', MOIDA_BY_MODA: '1' },
    });
    const id = `p${randomBytes(6).toString('hex')}`;
    const proc: Proc = {
      id,
      name: name.slice(0, 80),
      command: line.slice(0, 300),
      startedAt: new Date().toISOString(),
      cwd,
      child,
      total: 0,
      ring: Buffer.alloc(0),
      exit: null,
      running: true,
      timer: setTimeout(() => this.kill(proc), this.maxMs),
    };
    proc.timer.unref?.();
    const take = (chunk: Buffer) => {
      proc.total += chunk.length;
      const joined = Buffer.concat([proc.ring, chunk]);
      proc.ring = joined.length > RING ? joined.subarray(joined.length - RING) : joined;
    };
    child.stdout?.on('data', take);
    child.stderr?.on('data', take);
    const ended = (code: number | null) => {
      if (!proc.running) return;
      clearTimeout(proc.timer);
      proc.running = false;
      proc.exit = code;
      this.trim();
      this.listener?.();
    };
    child.on('error', (e: NodeJS.ErrnoException) => {
      take(Buffer.from(`\n[${e.code === 'ENOENT' ? '프로그램이 없어요' : e.message}]\n`));
      ended(null);
    });
    child.on('close', (code) => ended(code));
    this.procs.set(id, proc);
    this.listener?.();
    return { id, name: proc.name, command: proc.command, startedAt: proc.startedAt };
  }

  /** since 뒤의 출력 (없거나 지난 위치면 남은 64KB) */
  peek(id: unknown, since: unknown): unknown {
    const proc = this.need(id);
    const from = Math.max(
      typeof since === 'number' && since >= 0 ? since : 0,
      proc.total - proc.ring.length,
    );
    const slice = proc.ring.subarray(proc.ring.length - (proc.total - Math.min(from, proc.total)));
    return {
      procId: proc.id,
      running: proc.running,
      ...(proc.running ? {} : { exit: proc.exit }),
      out: this.mask.hide(slice.toString('utf8')),
      next: proc.total,
      ...(typeof since === 'number' && since < proc.total - proc.ring.length ? { cut: true } : {}),
    };
  }

  stop(id: unknown): unknown {
    const proc = this.need(id);
    if (proc.running) this.kill(proc);
    return { procId: proc.id, stopping: proc.running };
  }

  stopAll(): void {
    for (const proc of this.procs.values()) if (proc.running) this.kill(proc);
  }

  private kill(proc: Proc): void {
    proc.child.kill('SIGTERM');
    const hard = setTimeout(() => {
      if (proc.running) proc.child.kill('SIGKILL');
    }, KILL_MS);
    hard.unref?.();
  }

  private need(id: unknown): Proc {
    const proc = typeof id === 'string' ? this.procs.get(id) : undefined;
    if (!proc) throw new HandError('no_proc', `그런 명령이 없어요: ${String(id)}`);
    return proc;
  }

  /** 끝난 것은 최근 10개만 */
  private trim(): void {
    const ended = [...this.procs.values()].filter((p) => !p.running);
    for (const p of ended.slice(0, Math.max(0, ended.length - ENDED_KEEP))) this.procs.delete(p.id);
  }
}
