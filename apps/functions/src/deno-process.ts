import { spawn } from 'node:child_process';

/** 호출 하나의 끝 */
export type InvokeResult = 'ok' | 'error' | 'timeout' | 'oom';

/** 호출 하나의 결과 (서버에 그대로 돌려준다) */
export interface InvokeOutcome {
  result: InvokeResult;
  output: unknown;
  error: string | null;
  /** 함수의 로그 (앞 LOG_BYTES까지, 비밀값은 가린다) */
  log: string;
  ms: number;
}

/** Deno 프로세스 하나에 줄 것 */
export interface DenoJob {
  entry: string;
  cwd: string;
  importMap: string;
  /** --allow-net에 넣을 호스트 (서버 주소 host:port와 앱의 outbound) */
  net: readonly string[];
  /** 나가는 프록시 주소 (앱 id · 토큰이 든 http://…), 없으면 프록시 없이 */
  proxy: string | null;
  /** 프록시를 거치지 않을 호스트 (서버) */
  noProxy: string;
  stdin: string;
  timeoutMs: number;
  secrets: readonly string[];
}

// 앱 함수 호출 하나 = Deno 프로세스 하나 (docs/앱함수.md 3장, 원칙 11). 막는 것:
//   권한: 읽기 · 쓰기 · 환경 변수 · 실행 · ffi · sys 없음. 네트워크는 서버와 선언한 outbound 호스트만 (--allow-net).
//         모듈은 원격 · npm 없이 받아 둔 파일만 (--no-remote --no-npm --cached-only), 설정 파일 · lock 파일을 찾지 않는다
//   메모리: V8 힙 128MB (--max-old-space-size, 넘으면 V8가 프로세스를 멈춘다 → oom)
//   시간: 벽시계 timeoutMs가 지나면 SIGKILL (→ timeout), CPU 초는 prlimit으로 (무한 반복이 벽시계 전에 CPU를 다 쓰지 않게)
//   크기: 표준 출력(결과) 1MB, 표준 오류(로그)는 앞 4KB만
// 환경 변수는 아래 몇 개만 넘긴다 (감독의 환경을 물려주지 않는다).
export class DenoProcess {
  static readonly HEAP_MB = 128;
  static readonly OUTPUT_BYTES = 1024 * 1024;
  static readonly LOG_BYTES = 4096;
  /** V8가 메모리가 모자라 멈출 때의 끝 (SIGTRAP · SIGABRT) */
  private static readonly OOM_SIGNALS = ['SIGTRAP', 'SIGABRT'];
  private static readonly OOM_TEXT = /out of memory|heap limit/i;

  constructor(
    private readonly deno: string,
    /** prlimit 경로 (없으면 CPU 한도 없이: 개발 컴퓨터) */
    private readonly prlimit: string | null,
    /** Deno가 TS를 바꾼 결과를 두는 곳 (DENO_DIR) */
    private readonly denoDir: string,
  ) {}

  args(job: DenoJob): string[] {
    return [
      'run',
      '--no-prompt',
      '--no-remote',
      '--no-npm',
      '--cached-only',
      '--no-config',
      '--no-lock',
      `--import-map=${job.importMap}`,
      `--v8-flags=--max-old-space-size=${DenoProcess.HEAP_MB}`,
      `--allow-net=${job.net.join(',')}`,
      job.entry,
    ];
  }

  run(job: DenoJob): Promise<InvokeOutcome> {
    const started = Date.now();
    const cpu = Math.max(1, Math.ceil(job.timeoutMs / 1000));
    const [command, args] = this.prlimit
      ? [this.prlimit, [`--cpu=${cpu}`, '--', this.deno, ...this.args(job)]]
      : [this.deno, this.args(job)];
    const env: Record<string, string> = {
      DENO_DIR: this.denoDir,
      DENO_NO_UPDATE_CHECK: '1',
      NO_COLOR: '1',
      NO_PROXY: job.noProxy,
    };
    if (job.proxy) {
      env.HTTPS_PROXY = job.proxy;
      env.HTTP_PROXY = job.proxy;
    }
    return new Promise((resolve) => {
      const child = spawn(command, args, { cwd: job.cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
      const out: Buffer[] = [];
      let outBytes = 0;
      let log = '';
      let timedOut = false;
      let tooBig = false;
      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, job.timeoutMs);
      child.stdout.on('data', (chunk: Buffer) => {
        outBytes += chunk.length;
        if (outBytes > DenoProcess.OUTPUT_BYTES) {
          tooBig = true;
          child.kill('SIGKILL');
        } else out.push(chunk);
      });
      child.stderr.on('data', (chunk: Buffer) => {
        if (log.length < DenoProcess.LOG_BYTES * 2) log += chunk.toString('utf8');
      });
      child.stdin.on('error', () => {});
      child.stdin.end(job.stdin);
      const finish = (code: number | null, signal: NodeJS.Signals | null, spawnError?: Error) => {
        clearTimeout(timer);
        const ms = Date.now() - started;
        const shown = DenoProcess.hide(log, job.secrets);
        const done = (result: InvokeResult, output: unknown, error: string | null) =>
          resolve({ result, output, error, log: DenoProcess.cut(shown), ms });
        if (spawnError)
          return done('error', null, `함수 칸이 Deno를 띄우지 못했어요: ${spawnError.message}`);
        if (tooBig) return done('error', null, '결과가 1MB를 넘어요');
        if (timedOut || signal === 'SIGXCPU') return done('timeout', null, '시간 한도를 넘었어요');
        if (
          DenoProcess.OOM_TEXT.test(log) ||
          (signal && DenoProcess.OOM_SIGNALS.includes(signal)) ||
          code === 133
        )
          return done('oom', null, '메모리 한도를 넘었어요');
        const parsed = DenoProcess.parse(Buffer.concat(out).toString('utf8'));
        if (parsed && parsed.ok === true) return done('ok', parsed.output ?? null, null);
        if (parsed && parsed.ok === false)
          return done('error', null, DenoProcess.hide(String(parsed.error ?? ''), job.secrets));
        const tail = shown.trim().split('\n').slice(-3).join('\n');
        return done('error', null, tail || `함수가 결과 없이 끝났어요 (끝 ${code ?? signal})`);
      };
      child.on('error', (error) => finish(null, null, error));
      child.on('close', (code, signal) => finish(code, signal));
    });
  }

  private static parse(text: string): { ok?: unknown; output?: unknown; error?: unknown } | null {
    try {
      const value = JSON.parse(text);
      return value !== null && typeof value === 'object' ? value : null;
    } catch {
      return null;
    }
  }

  /** 함수가 로그에 찍은 비밀값을 가린다 (짧은 값은 흔한 글자와 겹쳐 가리지 않는다) */
  static hide(text: string, secrets: readonly string[]): string {
    let hidden = text;
    for (const secret of secrets)
      if (secret.length >= 6) hidden = hidden.split(secret).join('[비밀]');
    return hidden;
  }

  private static cut(text: string): string {
    const bytes = Buffer.from(text, 'utf8');
    if (bytes.length <= DenoProcess.LOG_BYTES) return text;
    return `${bytes.subarray(0, DenoProcess.LOG_BYTES).toString('utf8')}\n…(로그가 4KB를 넘어 잘랐어요)`;
  }
}
