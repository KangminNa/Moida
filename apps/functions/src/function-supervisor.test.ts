import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { CodeCache } from './code-cache';
import type { DenoJob, InvokeOutcome } from './deno-process';
import { FunctionSupervisor } from './function-supervisor';
import { RunQueue } from './run-queue';

// 감독 (docs/앱함수.md 3장): Deno 대신 받은 일을 적어 두는 실행기로, 요청 모양 · 코드 받기 · 줄 · 프록시 인증을 본다.
// 실제 Deno로 도는 시험은 deno-process.test.ts (deno가 있을 때만)

const APP = '0190c0de-0000-7000-8000-000000000001';
const TOKEN = `${APP}.abcdefghijklmnopqrstuvwxyz`;
const source = Buffer.from('export default () => 1;\n');
const hash = createHash('sha256').update(source).digest('hex');

class Recorder {
  jobs: DenoJob[] = [];
  hold: Promise<void> | null = null;
  async run(job: DenoJob): Promise<InvokeOutcome> {
    this.jobs.push(job);
    if (this.hold) await this.hold;
    return { result: 'ok', output: { echoed: true }, error: null, log: '', ms: 1 };
  }
}

const body = (extra: Record<string, unknown> = {}) => ({
  app: APP,
  fn: 'pay',
  file: 'functions/pay.ts',
  code: { 'functions/pay.ts': hash },
  outbound: ['api.example.com'],
  token: TOKEN,
  secrets: { PAY_KEY: 'sk_live_abcdef' },
  trigger: { kind: 'call' },
  member: null,
  input: { amount: 1000 },
  ...extra,
});

describe('함수 칸의 감독', () => {
  let dir: string;
  let base: string;
  let supervisor: FunctionSupervisor;
  const recorder = new Recorder();
  const fetched: string[] = [];

  before(async () => {
    dir = mkdtempSync(join(tmpdir(), 'moida-fn-'));
    const cache = new CodeCache(dir, resolve(__dirname, '../runtime'), async (h, token) => {
      fetched.push(`${h}:${token}`);
      return source;
    });
    await cache.start();
    supervisor = new FunctionSupervisor(
      {
        server: new URL('http://moida-server:4000'),
        proxy: new URL('http://fn-egress:3128'),
      },
      cache,
      new RunQueue(1, 1, 1),
      recorder,
      () => {},
    );
    const address = await supervisor.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${address.port}`;
  });

  after(async () => {
    await supervisor.close();
    rmSync(dir, { recursive: true, force: true });
  });

  const invoke = (raw: unknown) =>
    fetch(`${base}/invoke`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(raw),
    });

  test('코드를 해시로 한 번만 받아 시작 파일을 만들고, 권한 · 프록시 인증 · 입력을 Deno에 넘긴다', async () => {
    const res = await invoke(body());
    assert.equal(res.status, 200);
    assert.deepEqual(((await res.json()) as { output: unknown }).output, { echoed: true });
    await invoke(body());
    assert.equal(fetched.length, 1, '같은 버전은 다시 받지 않는다');
    assert.equal(fetched[0], `${hash}:${TOKEN}`);
    const job = recorder.jobs[0] as DenoJob;
    assert.deepEqual(job.net, ['moida-server:4000', 'api.example.com']);
    assert.equal(new URL(job.proxy ?? '').username, APP);
    assert.equal(new URL(job.proxy ?? '').password, TOKEN);
    assert.equal(job.noProxy, 'moida-server');
    const stdin = JSON.parse(job.stdin);
    assert.equal(stdin.server, 'http://moida-server:4000');
    assert.deepEqual(stdin.input, { amount: 1000 });
    assert.deepEqual(job.secrets, ['sk_live_abcdef']);
    const entry = readFileSync(job.entry, 'utf8');
    assert.match(entry, /import handler from '\.\/functions\/pay\.ts'/);
    assert.ok(existsSync(join(job.cwd, 'functions/pay.ts')));
  });

  test('나갈 주소가 없으면 프록시를 주지 않는다 (서버에만 닿는다)', async () => {
    recorder.jobs = [];
    await invoke(body({ outbound: [] }));
    assert.equal(recorder.jobs[0]?.proxy, null);
    assert.deepEqual(recorder.jobs[0]?.net, ['moida-server:4000']);
  });

  test('틀린 요청은 400: 코드 자리 밖의 파일 · 와일드카드 주소 · 모르는 파일', async () => {
    for (const wrong of [
      body({ file: 'functions/../x.ts', code: { 'functions/../x.ts': hash } }),
      body({ outbound: ['*.example.com'] }),
      body({ file: 'functions/other.ts' }),
      body({ code: { 'functions/pay.ts': 'zz' } }),
      body({ secrets: { lower: 'x' } }),
    ])
      assert.equal((await invoke(wrong)).status, 400, JSON.stringify(wrong));
  });

  test('줄이 가득 차면 503', async () => {
    let open = () => {};
    recorder.hold = new Promise<void>((r) => {
      open = r;
    });
    const first = invoke(body());
    await new Promise((r) => setTimeout(r, 50));
    const second = invoke(body());
    await new Promise((r) => setTimeout(r, 50));
    const third = await invoke(body());
    assert.equal(third.status, 503);
    open();
    recorder.hold = null;
    assert.equal((await first).status, 200);
    assert.equal((await second).status, 200);
  });

  test('받은 코드의 해시가 맞지 않으면 돌리지 않는다 (502)', async () => {
    const other = mkdtempSync(join(tmpdir(), 'moida-fn-'));
    const cache = new CodeCache(other, resolve(__dirname, '../runtime'), async () =>
      Buffer.from('바뀐 내용'),
    );
    await cache.start();
    const bad = new FunctionSupervisor(
      { server: new URL('http://moida-server:4000'), proxy: null },
      cache,
      new RunQueue(1, 1, 1),
      recorder,
      () => {},
    );
    const address = await bad.listen(0, '127.0.0.1');
    const res = await fetch(`http://127.0.0.1:${address.port}/invoke`, {
      method: 'POST',
      body: JSON.stringify(body()),
    });
    assert.equal(res.status, 502);
    await bad.close();
    rmSync(other, { recursive: true, force: true });
  });
});
