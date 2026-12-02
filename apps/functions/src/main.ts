import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { CodeCache } from './code-cache';
import { DenoProcess } from './deno-process';
import { FunctionSupervisor } from './function-supervisor';
import { RunQueue } from './run-queue';

// 앱 함수 칸의 감독 진입점 (docs/앱함수.md 3장).
//   FN_PORT           듣는 포트 (기본 4100, 내부망 fn-internal에서 서버 · 에이전트만 부른다)
//   FN_SERVER_URL     서버의 내부 주소 (기본 http://moida-server:4000): 함수의 moida.*가 닿는 곳, 코드 파일을 받는 곳
//   FN_PROXY_URL      나가는 프록시 (기본 없음 = 바깥으로 못 나간다). compose는 http://fn-egress:3128
//   FN_DENO           deno 실행 파일 (기본 deno), FN_PRLIMIT prlimit (기본 /usr/bin/prlimit, 없으면 CPU 한도 없이)
//   FN_CACHE_DIR      코드 자리 (기본 /tmp/moida-fn, tmpfs), FN_RUNTIME_DIR run.js · sdk.js (기본 ../runtime)
//   FN_CONCURRENCY    동시에 도는 호출 (기본 4), FN_APP_CONCURRENCY 앱 하나의 몫 (기본 2), FN_QUEUE 줄 (기본 32)
async function main(): Promise<void> {
  const env = process.env;
  const port = Number(env.FN_PORT ?? 4100);
  const server = new URL(env.FN_SERVER_URL ?? 'http://moida-server:4000');
  const proxy = env.FN_PROXY_URL ? new URL(env.FN_PROXY_URL) : null;
  const root = env.FN_CACHE_DIR ?? '/tmp/moida-fn';
  const runtime = resolve(env.FN_RUNTIME_DIR ?? join(__dirname, '../runtime'));
  const prlimit = env.FN_PRLIMIT ?? '/usr/bin/prlimit';
  const cache = new CodeCache(root, runtime, async (hash, token) => {
    const res = await fetch(new URL(`/api/fn/files/${hash}`, server), {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) throw new Error(`코드 파일을 받지 못했어요 (${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  });
  await cache.start();
  const deno = new DenoProcess(
    env.FN_DENO ?? 'deno',
    existsSync(prlimit) ? prlimit : null,
    join(root, 'deno'),
  );
  const queue = new RunQueue(
    Number(env.FN_CONCURRENCY ?? 4),
    Number(env.FN_APP_CONCURRENCY ?? 2),
    Number(env.FN_QUEUE ?? 32),
  );
  const supervisor = new FunctionSupervisor({ server, proxy }, cache, queue, deno, (line) =>
    console.log(line),
  );
  const address = await supervisor.listen(port);
  console.log(
    `앱 함수 칸을 시작했어요: :${address.port}, 서버 ${server.origin}, 프록시 ${proxy ? proxy.host : '없음'}`,
  );
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.once(signal, () => {
      void supervisor.close().then(() => process.exit(0));
    });
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
