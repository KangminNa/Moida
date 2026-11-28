import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { CodeCache } from './code-cache';
import type { DenoJob, InvokeOutcome } from './deno-process';
import { BadInvoke, InvokeRequest } from './invoke-request';
import { QueueFull, type RunQueue } from './run-queue';

/** 호출 하나를 실제로 돌리는 것 (Deno 프로세스, 시험은 바꿔 끼운다) */
export interface Executor {
  run(job: DenoJob): Promise<InvokeOutcome>;
}

/** 감독의 설정 (main.ts가 환경 변수에서 읽는다) */
export interface SupervisorConfig {
  /** 서버의 내부 주소 (http://moida-server:4000): 함수가 moida.*로 닿는 곳 */
  server: URL;
  /** 함수가 바깥으로 나가는 프록시 (http://fn-egress:3128), 없으면 바깥으로 나가지 못한다 */
  proxy: URL | null;
}

// 앱 함수 칸의 감독 (docs/앱함수.md 3장, 원칙 11). 서버만 닿는 내부망(fn-internal)에서 POST /invoke 하나를 받는다:
//   요청 모양 확인 → 줄 서기(RunQueue) → 코드 자리 준비(CodeCache, 없으면 서버에서 해시로 받기) → Deno 프로세스 하나 → 결과
// 무엇을 불러도 되는지(공개된 버전 · call 규칙 · 회원)는 서버가 정해서 보낸다. 감독은 DB · 서버 키를 갖지 않는다.
// 요청 본문(비밀값 · 토큰 · 입력)은 기록하지 않는다. 로그에는 앱 · 함수 · 결과 · 걸린 시간만.
export class FunctionSupervisor {
  static readonly BODY_BYTES = 2 * 1024 * 1024;
  private readonly server: Server;

  constructor(
    private readonly config: SupervisorConfig,
    private readonly cache: CodeCache,
    private readonly queue: RunQueue,
    private readonly executor: Executor,
    private readonly log: (line: string) => void,
  ) {
    this.server = createServer((req, res) => {
      void this.handle(req, res);
    });
  }

  async listen(port: number, host = '0.0.0.0'): Promise<AddressInfo> {
    await new Promise<void>((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, host, () => {
        this.server.off('error', reject);
        resolve();
      });
    });
    return this.server.address() as AddressInfo;
  }

  async close(): Promise<void> {
    const closed = new Promise<void>((resolve) => this.server.close(() => resolve()));
    this.server.closeAllConnections();
    await closed;
  }

  /** 서버 주소의 host:port (--allow-net · NO_PROXY) */
  private get serverHost(): string {
    const { hostname, port, protocol } = this.config.server;
    return `${hostname}:${port || (protocol === 'https:' ? '443' : '80')}`;
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method === 'GET' && req.url === '/health')
      return this.send(res, 200, { ok: true, busy: this.queue.busy });
    if (req.method !== 'POST' || req.url !== '/invoke')
      return this.send(res, 404, { message: '없는 주소예요' });
    let invoke: InvokeRequest;
    try {
      invoke = InvokeRequest.from(JSON.parse(await this.body(req)));
    } catch (error) {
      const message = error instanceof BadInvoke ? error.message : '본문이 JSON이 아니에요';
      return this.send(res, 400, { message });
    }
    try {
      const outcome = await this.queue.run(invoke.app, () => this.invoke(invoke));
      this.log(`${invoke.app} ${invoke.fn} ${outcome.result} ${outcome.ms}ms`);
      return this.send(res, 200, outcome);
    } catch (error) {
      if (error instanceof QueueFull) return this.send(res, 503, { message: error.message });
      this.log(`${invoke.app} ${invoke.fn} 준비 실패: ${(error as Error).message}`);
      return this.send(res, 502, { message: '함수 코드를 준비하지 못했어요' });
    }
  }

  private async invoke(invoke: InvokeRequest): Promise<InvokeOutcome> {
    const { job } = invoke;
    const entry = await this.cache.entryOf(invoke.code, invoke.fn, invoke.file, job.token);
    const proxy = this.config.proxy ? new URL(this.config.proxy) : null;
    if (proxy) {
      // 나가는 프록시가 이 앱의 outbound만 열게: 앱 id와 이번 호출의 토큰을 프록시 인증으로 싣는다
      proxy.username = invoke.app;
      proxy.password = job.token;
    }
    return this.executor.run({
      entry,
      cwd: entry.slice(0, entry.lastIndexOf('/')),
      importMap: this.cache.importMap,
      net: [this.serverHost, ...invoke.outbound],
      proxy: proxy && invoke.outbound.length > 0 ? proxy.href : null,
      noProxy: this.config.server.hostname,
      stdin: JSON.stringify({ ...job, server: this.config.server.origin }),
      timeoutMs: invoke.timeoutMs,
      secrets: invoke.secretValues,
    });
  }

  private body(req: IncomingMessage): Promise<string> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      let size = 0;
      req.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > FunctionSupervisor.BODY_BYTES) {
          reject(new BadInvoke('본문이 너무 커요'));
          req.destroy();
        } else chunks.push(chunk);
      });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  private send(res: ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  }
}
