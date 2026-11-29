import type { AgentUser } from './agent-user';
import { Json } from './json';
import type { QaFeature } from './qa-features';

/** 기능 하나를 눌러 본 결과 */
export class QaRun {
  constructor(
    readonly id: string,
    /** passed · failed · untested(함수를 돌리지 못했거나 관리자 기능) */
    readonly result: 'passed' | 'failed' | 'untested',
    readonly detail: string,
  ) {}
}

// 앱 QA의 드라이버 (2026-11-29, docs/스토어.md 16장). Playwright로 칸의 Chromium을 띄워 기능마다 순서대로 누른다.
// AI가 만든 화면과 함수를 여는 것이라 agent로 돈다 (ShotBrowser와 같다). QA 사이트(127.0.0.1) 밖으로 나가는 요청은 막는다.
// 화면의 moida.fn은 가로채 그 앱의 functions/ 코드를 Deno로 돌린다 (함수 칸의 run.js · sdk.js 그대로, 서버 대신 QA 사이트).
// Deno가 없으면 가로채지 않아 QA 사이트가 untested로 답한다. 쓰기 · 거절은 QA 사이트의 기록으로 확인한다
export class QaDriver {
  private static readonly TIMEOUT_MS = 180_000;
  private static readonly REPORT_MAX = 256 * 1024;

  constructor(
    private readonly agent: AgentUser,
    private readonly chromium: string,
    private readonly playwright: string,
    private readonly deno: string | null,
  ) {}

  async run(
    origin: string,
    key: string,
    features: readonly QaFeature[],
    outDir: string,
    room: { workDir: string; env(): Record<string, string> },
    signal: AbortSignal,
  ): Promise<readonly QaRun[] | string> {
    const job = {
      playwright: this.playwright,
      chromium: this.chromium,
      deno: this.deno,
      origin,
      key,
      outDir,
      features: features.map((f) => ({ id: f.id, who: f.who, path: f.path, steps: f.steps })),
    };
    const out = await this.agent.exec(process.execPath, ['-e', QA_SCRIPT, JSON.stringify(job)], {
      cwd: room.workDir,
      env: room.env(),
      timeoutMs: QaDriver.TIMEOUT_MS,
      signal,
      stdoutMax: QaDriver.REPORT_MAX,
    });
    if (!out.ok || out.stdout === null) return `QA 스크립트가 끝나지 못했어요 (${out.how})`;
    const body = Json.parse(out.stdout.toString('utf8'));
    if (body === null) return 'QA 스크립트의 답을 읽지 못했어요';
    const failed = body.optionalText('failed');
    if (failed !== null) return failed;
    return body.list('features').map((f) => {
      const result = f.text('result');
      return new QaRun(
        f.text('id'),
        result === 'passed' || result === 'untested' ? result : 'failed',
        f.optionalText('detail') ?? '',
      );
    });
  }
}

/** agent가 node -e로 돌리는 QA 스크립트. argv[1]은 위 job의 JSON. 답은 표준 출력의 JSON 한 개 */
const QA_SCRIPT = String.raw`
const job = JSON.parse(process.argv[1]);
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const cut = (s) => String(s).slice(0, 300);
let short = null;
try {
  short = fs.mkdtempSync('/tmp/moida-qa-');
  process.env.TMPDIR = short;
} catch {}
const ctl = async (what, body) => {
  const res = await fetch(job.origin + '/_qa/ctl/' + what, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'x-qa-key': job.key, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return res.status === 204 ? null : { status: res.status, body: await res.json().catch(() => null) };
};
let fnDir = null;
async function prepareFunctions() {
  if (fnDir !== null) return fnDir;
  const got = (await ctl('fn-files')).body;
  if (!got || !got.runtime) return (fnDir = '');
  const dir = path.join(short || fs.mkdtempSync('/tmp/moida-qa-'), 'fn');
  for (const [name, text] of Object.entries(got.files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  fs.writeFileSync(path.join(dir, 'run.js'), got.runtime.run);
  fs.writeFileSync(path.join(dir, 'sdk.js'), got.runtime.sdk);
  fs.writeFileSync(path.join(dir, 'import_map.json'), JSON.stringify({ imports: { moida: 'file://' + path.join(dir, 'sdk.js') } }));
  return (fnDir = dir);
}
async function runFunction(route) {
  const url = route.request().url();
  const name = decodeURIComponent(url.split('/_qa/api/fn/')[1].split('?')[0]);
  const dir = await prepareFunctions();
  const file = ['ts', 'js'].map((e) => 'functions/' + name + '.' + e).find((f) => dir && fs.existsSync(path.join(dir, f)));
  if (!dir || !file) return route.continue();
  const token = await ctl('fn-token', { name });
  if (token.status !== 200) return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: (token.body && token.body.message) || '없는 함수예요' }) });
  const entry = path.join(dir, '_entry_' + name + '.js');
  fs.writeFileSync(entry, "import handler from './" + file + "';\nimport { run } from './run.js';\nawait run(handler);\n");
  let input = {};
  try { input = JSON.parse(route.request().postData() || '{}'); } catch {}
  const host = new URL(job.origin).host;
  const out = spawnSync(job.deno, ['run', '--no-prompt', '--no-remote', '--no-npm', '--no-config', '--no-lock', '--import-map=' + path.join(dir, 'import_map.json'), '--allow-net=' + host, entry], {
    input: JSON.stringify({ input, trigger: { kind: 'call' }, member: token.body.member, secrets: {}, token: token.body.token, server: job.origin }),
    timeout: 10000,
    env: { DENO_DIR: path.join(dir, '.deno'), NO_PROXY: '127.0.0.1', PATH: process.env.PATH || '' },
    maxBuffer: 1024 * 1024,
  });
  let answer = { ok: false, error: out.error ? cut(out.error.message) : cut((out.stderr || '').toString() || '함수가 답하지 않았어요') };
  try { if (out.stdout && out.stdout.length) answer = JSON.parse(out.stdout.toString()); } catch {}
  await ctl('fn-done', { name, outcome: answer.ok ? 'ok' : 'error' });
  const body = answer.ok ? { result: 'ok', output: answer.output } : { result: 'error', error: answer.error };
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}
const isCss = (s) => /^[.#\[]|^[a-z][a-z0-9-]*([.#\[:\s>]|$)/i.test(s) && !/\s{2}|[가-힣]/.test(s);
async function step(page, s, since) {
  const timeout = 5000;
  if (s.kind === 'click') {
    const target = isCss(s.target) ? page.locator(s.target).first() : page.getByText(s.target, { exact: false }).first();
    await target.click({ timeout });
    await page.waitForTimeout(400);
  } else if (s.kind === 'fill') await page.locator(s.target).first().fill(s.value, { timeout });
  else if (s.kind === 'as') {
    await ctl('as', { who: s.target });
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(400);
  } else if (s.kind === 'expect') await page.getByText(s.target, { exact: false }).first().waitFor({ timeout });
  else if (s.kind === 'expectRow' || s.kind === 'expectDenied') {
    for (let i = 0; i < 15; i++) {
      const log = (await ctl('log')).body;
      const writes = log.writes.slice(since.writes);
      const calls = log.calls.slice(since.calls);
      if (s.kind === 'expectRow') {
        const r = s.row;
        if (writes.some((w) => w.ok && w.table === r.table && w.op === r.op && w.via === r.via)) return;
        const other = writes.find((w) => w.table === r.table && w.op === r.op);
        if (i === 14) throw new Error(other ? r.table + ' ' + r.op + '가 ' + (other.ok ? other.via + ' 길로 됐어요 (기대: ' + r.via + ')' : '거절됐어요: ' + other.reason) : r.table + '에 ' + r.op + '가 없었어요 (' + r.via + ')');
      } else {
        if (writes.some((w) => !w.ok) || calls.some((c) => c.outcome === 'refused')) return;
        if (i === 14) throw new Error('거절을 기대했는데 ' + (writes.length ? '쓰기가 됐어요' : '아무 요청도 없었어요'));
      }
      await page.waitForTimeout(200);
    }
  }
}
(async () => {
  const { chromium } = require(job.playwright);
  fs.mkdirSync(job.outDir, { recursive: true });
  const browser = await chromium.launch({ executablePath: job.chromium, args: ['--no-sandbox', '--no-proxy-server', '--disable-gpu'] });
  const results = [];
  try {
    for (const f of job.features) {
      if (f.who === 'admin') {
        results.push({ id: f.id, result: 'untested', detail: '관리자 기능은 QA에서 누르지 않아요 (콘솔)' });
        continue;
      }
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', locale: 'ko-KR' });
      await context.route('**/*', (route) => {
        const url = route.request().url();
        if (url.startsWith(job.origin + '/_qa/api/fn/') && job.deno) return runFunction(route).catch((e) => route.fulfill({ status: 500, body: cut(e.message) }));
        return url === job.origin || url.startsWith(job.origin + '/') ? route.continue() : route.abort();
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(cut(e.message)));
      await ctl('as', { who: f.who === 'member' ? 'A' : 'visitor' });
      const start = (await ctl('log')).body;
      const since = { writes: start.writes.length, calls: start.calls.length };
      let result = 'passed';
      let detail = '';
      try {
        await page.goto(job.origin + '/' + f.path, { waitUntil: 'load', timeout: 20000 });
        await page.waitForTimeout(600);
        for (const s of f.steps) await step(page, s, since);
      } catch (e) {
        result = 'failed';
        detail = cut(e && e.message ? e.message.split('\n')[0] : e);
        await page.screenshot({ path: path.join(job.outDir, 'qa-' + f.id + '.png') }).catch(() => {});
      }
      const end = (await ctl('log')).body;
      // 함수를 돌리지 못한 기능은 통과도 실패도 아니다 (그 뒤의 기대가 떨어진 것도 함수 탓이다)
      if (end.calls.slice(since.calls).some((c) => c.outcome === 'untested')) {
        result = 'untested';
        detail = '함수를 돌리지 못했어요 (이 러너에 Deno 없음)';
      }
      // 거절을 기대한 기능은 거절된 요청이 화면에서 오류로 나도 괜찮다
      if (result === 'passed' && errors.length && !f.steps.some((s) => s.kind === 'expectDenied')) {
        result = 'failed';
        detail = '화면 오류: ' + errors[0];
      }
      results.push({ id: f.id, result, detail });
      await context.close();
    }
  } finally {
    await browser.close();
  }
  process.stdout.write(JSON.stringify({ features: results }));
})()
  .catch((e) => process.stdout.write(JSON.stringify({ failed: 'QA 브라우저를 띄우지 못했어요: ' + cut(e && e.message ? e.message : e) })))
  .finally(() => short && fs.rmSync(short, { recursive: true, force: true }));
`;
