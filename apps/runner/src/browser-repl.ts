import { type ChildProcessByStdio, spawn } from 'node:child_process';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { REPL_MARK, REPL_SOURCE } from './browser-repl-child';
import { IntegrationRules } from './integration-rules';

/** browser_run 한 번의 답 (AI에게 그대로 간다) */
export type RunReply = {
  ok: boolean;
  value?: unknown;
  logs?: string;
  error?: string;
  url?: string;
  title?: string;
  tabs?: { i: number; url: string; title: string; current?: boolean }[];
  /** 코드가 stop()으로 멈춘 자리 (부모가 확인해 browser-stop.json으로 쓴다) */
  stop?: Record<string, unknown>;
};

/** REPL이 붙을 곳: 이 일의 관문 · 러너의 playwright-core · 화면을 남길 폴더 */
export type ReplPlace = { gate: string; playwright: string; steps: string };

// browser_run의 실행 칸 (2026-11-30, 브라우저 설계 1번 B단계). 일 하나 동안 자식 프로세스 하나를 띄워 두고(REPL),
// AI가 보낸 코드를 한 번에 하나씩 돌린다. 사이트 도구 실행기(IntegrationExec)와 같은 격리: 규칙 검사(browse)를 지난 코드만,
// 환경 변수는 비우고(러너 토큰 없음), node 권한 모델로 파일 읽기는 playwright-core와 화면 폴더 · 임시 폴더만, 쓰기는 그 둘만,
// 자식 프로세스 · worker는 막는다. 네트워크는 node가 막지 못한다: 관문의 바깥 가로채기(FetchGuard)와 탭 거르기가 맡는다.
// 시간을 넘기면 자식을 끄고, 다음 호출에서 다시 띄워 다시 붙는다 (탭은 브라우저에 남는다 · state는 사라진다).
export class BrowserRepl {
  static readonly TIMEOUT_MS = 60_000;
  static readonly TIMEOUT_MAX_MS = 120_000;
  /** playwright-core가 불러올 때 읽는 시스템 경로 (IntegrationExec와 같다) */
  private static readonly SYSTEM_READS = ['/proc/sys/fs/binfmt_misc/WSLInterop', '/run/WSL'];
  private child: ChildProcessByStdio<Writable, Readable, null> | null = null;
  private scratch: string | null = null;
  private buffer = '';
  private nextId = 1;
  private readonly waiting = new Map<
    number,
    { child: ChildProcessByStdio<Writable, Readable, null>; finish: (reply: RunReply) => void }
  >();
  /** 한 번에 하나씩: 앞 호출이 끝난 뒤에 돈다 */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly place: ReplPlace) {}

  /** 코드 하나를 돌린다. 규칙에 걸리면 돌리지 않는다 */
  run(code: string, timeoutMs = BrowserRepl.TIMEOUT_MS): Promise<RunReply> {
    const problems = IntegrationRules.problems(code, 'browse');
    if (problems.length > 0)
      return Promise.resolve({ ok: false, error: `규칙 검사: ${problems.join(' · ')}` });
    const limit = Math.min(Math.max(1_000, timeoutMs), BrowserRepl.TIMEOUT_MAX_MS);
    const next = this.queue.then(() => this.once(code, limit));
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** 자식을 끄고 임시 폴더를 지운다 */
  async close(): Promise<void> {
    this.kill();
    if (this.scratch) await rm(this.scratch, { recursive: true, force: true });
    this.scratch = null;
  }

  private async once(code: string, timeoutMs: number): Promise<RunReply> {
    const child = await this.start();
    const id = this.nextId++;
    return new Promise((done) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        this.kill();
        done({
          ok: false,
          error: `${Math.round(timeoutMs / 1000)}초 안에 끝나지 않아 멈췄어요 (다음 호출에서 다시 붙어요. state는 비워졌어요)`,
        });
      }, timeoutMs);
      this.waiting.set(id, {
        child,
        finish: (reply) => {
          clearTimeout(timer);
          done(reply);
        },
      });
      child.stdin.write(`${JSON.stringify({ id, code })}\n`);
    });
  }

  private async start(): Promise<ChildProcessByStdio<Writable, Readable, null>> {
    if (this.child && this.child.exitCode === null && !this.child.killed) return this.child;
    this.scratch ??= await mkdtemp(join(await realpath(tmpdir()), 'moida-run-'));
    const { playwright, steps } = this.place;
    const reads = [playwright, steps, this.scratch, ...BrowserRepl.SYSTEM_READS];
    const child = spawn(
      process.execPath,
      [
        '--permission',
        ...reads.map((path) => `--allow-fs-read=${path}`),
        `--allow-fs-write=${steps}`,
        `--allow-fs-write=${this.scratch}`,
        '-e',
        REPL_SOURCE,
      ],
      { env: { TMPDIR: this.scratch }, stdio: ['pipe', 'pipe', 'ignore'] },
    );
    this.child = child;
    this.buffer = '';
    child.stdout.on('data', (chunk: Buffer) => this.read(chunk.toString('utf8')));
    child.once('close', () => {
      if (this.child === child) this.child = null;
      // 답을 쓰기 전에 꺼졌으면 이 자식을 기다리던 호출을 실패로 끝낸다 (새로 띄운 자식의 호출은 그대로)
      for (const [id, waiting] of this.waiting) {
        if (waiting.child !== child) continue;
        this.waiting.delete(id);
        waiting.finish({ ok: false, error: '실행 칸이 꺼졌어요 (다음 호출에서 다시 붙어요)' });
      }
    });
    child.stdin.write(`${JSON.stringify(this.place)}\n`);
    return child;
  }

  private read(text: string): void {
    this.buffer += text;
    const lines = this.buffer.split('\n');
    this.buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith(REPL_MARK)) continue;
      let reply: RunReply & { id?: number };
      try {
        reply = JSON.parse(line.slice(REPL_MARK.length));
      } catch {
        continue;
      }
      const waiting = typeof reply.id === 'number' ? this.waiting.get(reply.id) : undefined;
      if (!waiting || reply.id === undefined) continue;
      this.waiting.delete(reply.id);
      const { id: _id, ...rest } = reply;
      waiting.finish(rest);
    }
  }

  private kill(): void {
    this.child?.kill('SIGKILL');
    this.child = null;
  }
}
