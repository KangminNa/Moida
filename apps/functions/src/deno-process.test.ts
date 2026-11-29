import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { CodeCache } from './code-cache';
import { type DenoJob, DenoProcess } from './deno-process';

// 실제 Deno로 함수 하나를 돌린다 (docs/앱함수.md 3장): 권한 · 시간 · 메모리 한도와 moida 모듈.
// deno가 없는 곳(CI)에서는 건너뛴다. 돌리려면 FN_TEST_DENO에 deno 실행 파일을 적거나 PATH에 둔다

function findDeno(): string | null {
  const given = process.env.FN_TEST_DENO;
  if (given) return existsSync(given) ? given : null;
  try {
    execFileSync('deno', ['--version'], { stdio: 'ignore' });
    return 'deno';
  } catch {
    return null;
  }
}

const deno = findDeno();
const prlimit = existsSync('/usr/bin/prlimit') ? '/usr/bin/prlimit' : null;
const APP = '0190c0de-0000-7000-8000-000000000002';
const TOKEN = `${APP}.token-for-this-call-only`;

describe('Deno 프로세스 (실제 deno)', { skip: deno === null ? 'deno가 없어요' : false }, () => {
  let dir: string;
  let server: Server;
  let serverHost: string;
  const files = new Map<string, Buffer>();
  const seen: string[] = [];
  let cache: CodeCache;
  let runner: DenoProcess;

  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'moida-deno-'));
    // 서버 흉내: 함수의 moida.from(...)이 부르는 api/fn/data
    server = createServer((req, res) => {
      seen.push(`${req.method} ${req.url} ${req.headers.authorization}`);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ rows: [{ id: 'r1', total: 3 }], more: false }));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    serverHost = `127.0.0.1:${(server.address() as AddressInfo).port}`;
    cache = new CodeCache(dir, resolve(__dirname, '../runtime'), async (hash) => {
      const found = [...files.values()].find(
        (b) => createHash('sha256').update(b).digest('hex') === hash,
      );
      if (!found) throw new Error('없는 파일');
      return found;
    });
    await cache.start();
    runner = new DenoProcess(deno as string, prlimit, join(dir, 'deno'));
  });

  after(() => {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  async function run(
    fn: string,
    code: Record<string, string>,
    extra: Partial<DenoJob> = {},
    job: Record<string, unknown> = {},
  ) {
    const map: Record<string, string> = {};
    for (const [path, text] of Object.entries(code)) {
      const bytes = Buffer.from(text);
      files.set(path, bytes);
      map[path] = createHash('sha256').update(bytes).digest('hex');
    }
    const file = `functions/${fn}.ts`;
    const entry = await cache.entryOf(map, fn, file, TOKEN);
    return runner.run({
      entry,
      cwd: entry.slice(0, entry.lastIndexOf('/')),
      importMap: cache.importMap,
      net: [serverHost],
      proxy: null,
      noProxy: '127.0.0.1',
      stdin: JSON.stringify({
        input: { n: 2 },
        trigger: { kind: 'call' },
        member: null,
        secrets: { PAY_KEY: 'sk_test_secret_value' },
        token: TOKEN,
        server: `http://${serverHost}`,
        ...job,
      }),
      timeoutMs: 5000,
      secrets: ['sk_test_secret_value'],
      ...extra,
    });
  }

  test('TS 함수가 입력을 받아 결과를 돌려주고, 상대 경로 · moida 모듈을 싣는다', async () => {
    const out = await run('sum', {
      'functions/lib/add.ts': 'export const add = (a: number, b: number): number => a + b;\n',
      'functions/sum.ts': `import { add } from './lib/add.ts';
import { moida } from 'moida';
export default async (input: { n: number }) => {
  console.log('로그', moida.secret('PAY_KEY'));
  const { rows } = await moida.from('orders').select().eq('total', 3).limit(5);
  return { value: add(input.n, 40), rows: rows.length, trigger: moida.trigger.kind };
};
`,
    });
    assert.equal(out.result, 'ok', out.error ?? out.log);
    assert.deepEqual(out.output, { value: 42, rows: 1, trigger: 'call' });
    assert.match(out.log, /로그 \[비밀\]/, '로그의 비밀값은 가린다');
    assert.ok(seen.some((s) => s.startsWith('GET /api/fn/data/orders?total=eq.3&limit=5 Bearer ')));
  });

  test('파일 · 환경 변수 · 다른 호스트 · 프로세스 실행 · 원격 모듈은 막힌다', async () => {
    const out = await run('probe', {
      'functions/probe.ts': `export default async () => {
  const tries: Record<string, string> = {};
  const attempt = async (name: string, work: () => unknown) => {
    try { await work(); tries[name] = 'allowed'; } catch (e) { tries[name] = (e as Error).name; }
  };
  await attempt('read', () => Deno.readTextFileSync('/etc/passwd'));
  await attempt('write', () => Deno.writeTextFileSync('/tmp/x', 'x'));
  await attempt('env', () => Deno.env.get('HOME'));
  await attempt('net', () => fetch('http://169.254.169.254/'));
  await attempt('run', () => new Deno.Command('id').outputSync());
  await attempt('remote', () => import('https://deno.land/std/version.ts'));
  return tries;
};
`,
    });
    assert.equal(out.result, 'ok', out.error ?? out.log);
    const tries = out.output as Record<string, string>;
    for (const [name, outcome] of Object.entries(tries))
      assert.notEqual(outcome, 'allowed', `${name}가 열려 있어요`);
  });

  test('시간 한도를 넘으면 timeout', async () => {
    const out = await run(
      'loop',
      { 'functions/loop.ts': 'export default () => { while (true) {} };\n' },
      { timeoutMs: 1500 },
    );
    assert.equal(out.result, 'timeout');
  });

  test('메모리 한도를 넘으면 oom', async () => {
    const out = await run(
      'hog',
      {
        'functions/hog.ts': `export default () => { const keep: string[] = []; while (true) keep.push('x'.repeat(1 << 20) + keep.length); };\n`,
      },
      { timeoutMs: 20_000 },
    );
    assert.equal(out.result, 'oom', out.error ?? '');
  });

  test('던진 오류는 error로 (비밀값은 가린다)', async () => {
    const out = await run('fail', {
      'functions/fail.ts': `import { moida } from 'moida';
export default () => { throw new Error('키가 틀려요 ' + moida.secret('PAY_KEY')); };\n`,
    });
    assert.equal(out.result, 'error');
    assert.equal(out.error, '키가 틀려요 [비밀]');
  });
});
