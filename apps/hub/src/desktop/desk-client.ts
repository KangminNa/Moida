import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { HandError, type HandFailCode } from '../hands';

// 데스크톱 손가락(moida-desk, Rust, apps/hub/desk)과 이야기하는 길 (H4, docs/허브.md 8j장).
// 한 줄에 JSON 하나: core → { id, op, args }, desk → { id, ok, data | code, message }.
// 판단은 모두 core(DesktopHand)가 한다. 손가락은 받은 대로 OS에 손만 댄다.
// 손가락이 죽으면 다음 부를 때 다시 띄운다. 한 번 부르는 데 15초를 넘기면 timeout

/** 손가락에게 묻는 길 (시험은 가짜를 넣는다) */
export interface DeskClient {
  call(
    op: string,
    args?: Readonly<Record<string, unknown>>,
    signal?: AbortSignal,
  ): Promise<unknown>;
  close(): void;
}

const CALL_MS = 15_000;

/** 손가락이 돌려준 code 가운데 공통 실패 code로 넘기는 것 */
const CODES: ReadonlySet<HandFailCode> = new Set([
  'not_found',
  'stale_target',
  'timeout',
  'secure',
  'out_of_scope',
  'no_hand',
  'too_large',
  'os_permission',
]);

interface Pending {
  resolve(data: unknown): void;
  reject(error: Error): void;
  timer: NodeJS.Timeout;
}

export class DeskProcess implements DeskClient {
  private child: ChildProcess | null = null;
  private readonly pending = new Map<string, Pending>();
  private seq = 0;

  constructor(private readonly path: string) {}

  /** 손가락 실행 파일: MOIDA_HUB_DESK → 앱 묶음(함께 실은 Node 옆) → 개발 빌드(apps/hub/desk/target/release) */
  static find(): string | null {
    const exe = process.platform === 'win32' ? 'moida-desk.exe' : 'moida-desk';
    const candidates = [
      process.env.MOIDA_HUB_DESK,
      join(dirname(process.execPath), exe),
      join(__dirname, '..', '..', 'desk', 'target', 'release', exe),
    ];
    return candidates.find((p): p is string => typeof p === 'string' && existsSync(p)) ?? null;
  }

  call(
    op: string,
    args: Readonly<Record<string, unknown>> = {},
    signal?: AbortSignal,
  ): Promise<unknown> {
    const child = this.start();
    const id = String(++this.seq);
    return new Promise<unknown>((resolve, reject) => {
      const done = () => {
        clearTimeout(timer);
        this.pending.delete(id);
        signal?.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        done();
        reject(signal?.reason instanceof Error ? signal.reason : new Error('멈췄어요'));
      };
      const timer = setTimeout(() => {
        done();
        reject(
          new HandError(
            'timeout',
            `데스크톱 손가락이 ${CALL_MS / 1000}초 안에 답하지 않았어요 (${op})`,
          ),
        );
      }, CALL_MS);
      this.pending.set(id, {
        resolve: (data) => {
          done();
          resolve(data);
        },
        reject: (error) => {
          done();
          reject(error);
        },
        timer,
      });
      signal?.addEventListener('abort', onAbort, { once: true });
      child.stdin?.write(`${JSON.stringify({ id, op, args })}\n`);
    });
  }

  close(): void {
    this.child?.kill();
    this.child = null;
  }

  private start(): ChildProcess {
    if (this.child) return this.child;
    const child = spawn(this.path, [], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    this.child = child;
    createInterface({ input: child.stdout as NodeJS.ReadableStream }).on('line', (line) =>
      this.receive(line),
    );
    const gone = () => {
      if (this.child === child) this.child = null;
      for (const p of [...this.pending.values()])
        p.reject(new HandError('no_hand', '데스크톱 손가락이 꺼졌어요. 다시 해 보세요'));
    };
    child.on('exit', gone);
    child.on('error', gone);
    return child;
  }

  private receive(line: string): void {
    let reply: { id?: unknown; ok?: unknown; data?: unknown; code?: unknown; message?: unknown };
    try {
      reply = JSON.parse(line);
    } catch {
      return;
    }
    const pending = typeof reply.id === 'string' ? this.pending.get(reply.id) : undefined;
    if (!pending) return;
    if (reply.ok === true) pending.resolve(reply.data ?? {});
    else pending.reject(DeskProcess.error(reply.code, reply.message));
  }

  static error(code: unknown, message: unknown): Error {
    const text = typeof message === 'string' ? message.slice(0, 300) : '데스크톱 손가락의 오류';
    return typeof code === 'string' && CODES.has(code as HandFailCode)
      ? new HandError(code as HandFailCode, text)
      : new Error(text);
  }
}
