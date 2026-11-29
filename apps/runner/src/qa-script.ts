// 앱 QA의 드라이버 스크립트 (2026-11-29, docs/스토어.md 16장). agent가 node -e로 돌린다. argv[1]은 QaDriver의 job JSON,
// 답은 표준 출력의 JSON 한 개 ({ features: [{ id, result, detail, stubs }] } | { failed }).
// 기능마다: 테스트용 응답을 QA 사이트에 알리고 → 화면을 열어 순서대로 누른다. 관리자 일(admin)은 화면이 아니라 QA 사이트의
// 콘솔 길(넣기 · 지우기)과 시험 호출로, run은 스케줄 · 웹훅 계기로 함수를 부른다. 회원의 직접 쓰기가 남긴 표 이벤트는
// 순서마다 꺼내 듣는 함수를 앱으로 부른다. 함수는 함수 칸과 같은 run.js · sdk.js를 Deno로, fetch는 덮개(_qa_net.js)가
// 선언한 outbound 호스트만 QA 사이트의 테스트용 응답으로 돌리고 나머지는 실제처럼 막는다 (바깥으로 나가지 않는다)
export const QA_SCRIPT = String.raw`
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
// 함수 안의 fetch 덮개: QA 사이트는 그대로, 선언한 https 호스트는 QA 사이트의 테스트용 응답으로, 나머지는 실제처럼 막는다
const NET = (server, token, outbound) => "const QA = " + JSON.stringify({ server, token, outbound }) + ";\n" +
  "const real = globalThis.fetch;\n" +
  "const deny = Deno.errors.NotCapable || Deno.errors.PermissionDenied;\n" +
  "globalThis.fetch = async (input, init) => {\n" +
  "  const req = new Request(input, init);\n" +
  "  const url = new URL(req.url);\n" +
  "  if (url.origin === new URL(QA.server).origin) return real(req);\n" +
  "  if (url.protocol !== 'https:' || !QA.outbound.includes(url.hostname)) {\n" +
  "    await real(QA.server + '/_qa/outbound/' + encodeURIComponent(url.hostname) + '/', { headers: { 'x-qa-fn': QA.token } }).catch(() => null);\n" +
  "    throw new deny('Requires net access to \"' + url.host + '\"');\n" +
  "  }\n" +
  "  return real(QA.server + '/_qa/outbound/' + encodeURIComponent(url.hostname) + url.pathname + url.search, { method: req.method === 'GET' || req.method === 'HEAD' ? req.method : 'POST', headers: { 'x-qa-fn': QA.token } });\n" +
  "};\n";
/** 함수 한 번: by는 call · admin · schedule · webhook · event. 답 { outcome: ok · error · refused · untested, output, error } */
async function invoke(name, by, input, trigger) {
  const dir = job.deno ? await prepareFunctions() : '';
  const file = ['ts', 'js'].map((e) => 'functions/' + name + '.' + e).find((f) => dir && fs.existsSync(path.join(dir, f)));
  if (!dir || !file) {
    await ctl('fn-done', { name, outcome: 'untested' });
    return { outcome: 'untested', error: '함수를 돌리지 못했어요 (이 러너에 Deno 없음)' };
  }
  const token = await ctl('fn-token', { name, by });
  if (token.status !== 200) return { outcome: 'refused', error: (token.body && token.body.message) || '부를 수 없는 함수예요' };
  const t = token.body;
  fs.writeFileSync(path.join(dir, '_qa_net.js'), NET(job.origin, t.token, t.outbound || []));
  const entry = path.join(dir, '_entry_' + name + '.js');
  fs.writeFileSync(entry, "import './_qa_net.js';\nimport handler from './" + file + "';\nimport { run } from './run.js';\nawait run(handler);\n");
  const host = new URL(job.origin).host;
  const out = spawnSync(job.deno, ['run', '--no-prompt', '--no-remote', '--no-npm', '--no-config', '--no-lock', '--import-map=' + path.join(dir, 'import_map.json'), '--allow-net=' + host, entry], {
    input: JSON.stringify({ input: input === undefined ? null : input, trigger, member: t.member, secrets: t.secrets || {}, token: t.token, server: job.origin }),
    timeout: 10000,
    env: { DENO_DIR: path.join(dir, '.deno'), NO_PROXY: '127.0.0.1', PATH: process.env.PATH || '' },
    maxBuffer: 1024 * 1024,
  });
  let answer = { ok: false, error: out.error ? cut(out.error.message) : cut((out.stderr || '').toString() || '함수가 답하지 않았어요') };
  try { if (out.stdout && out.stdout.length) answer = JSON.parse(out.stdout.toString()); } catch {}
  await ctl('fn-done', { name, outcome: answer.ok ? 'ok' : 'error' });
  return answer.ok ? { outcome: 'ok', output: answer.output } : { outcome: 'error', error: cut(answer.error) };
}
async function screenCall(route) {
  const url = route.request().url();
  const name = decodeURIComponent(url.split('/_qa/api/fn/')[1].split('?')[0]);
  let input = {};
  try { input = JSON.parse(route.request().postData() || '{}'); } catch {}
  const got = await invoke(name, 'call', input, { kind: 'call' });
  if (got.outcome === 'untested') return route.continue();
  if (got.outcome === 'refused') return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ message: got.error }) });
  const body = got.outcome === 'ok' ? { result: 'ok', output: got.output } : { result: 'error', error: got.error };
  return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
}
/** 회원의 직접 쓰기가 남긴 표 이벤트를 듣는 함수에 넘긴다 (서버의 AppDataChangedHandler처럼 앱으로) */
async function drainEvents() {
  for (let round = 0; round < 3; round++) {
    const got = (await ctl('events')).body;
    if (!got || got.events.length === 0) return;
    for (const e of got.events) await invoke(e.fn, 'event', null, { kind: 'event', table: e.table, op: e.op, id: e.id });
  }
}
// 속성 선택자(예: [aria-label='지도 핀: 카페'])는 값에 한글이 있어도 css로 본다
const isCss = (s) =>
  /^([a-z][a-z0-9-]*)?(\.[\w-]+)*\[[^\]]+\]$/i.test(s.trim()) ||
  (/^[.#\[]|^[a-z][a-z0-9-]*([.#\[:\s>]|$)/i.test(s) && !/\s{2}|[가-힣]/.test(s));
async function step(page, s, since) {
  const timeout = 5000;
  if (s.kind === 'click') {
    const target = isCss(s.target) ? page.locator(s.target).first() : page.getByText(s.target, { exact: false }).first();
    await target.click({ timeout });
    await page.waitForTimeout(400);
    await drainEvents();
  } else if (s.kind === 'fill') await page.locator(s.target).first().fill(s.value, { timeout });
  else if (s.kind === 'as') {
    await ctl('as', { who: s.target });
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(400);
  } else if (s.kind === 'admin' && s.target === 'call') {
    const got = await invoke(s.value, 'admin', s.data, { kind: 'admin' });
    if (got.outcome === 'refused' || got.outcome === 'error') throw new Error('관리자의 시험 호출 ' + s.value + ': ' + got.error);
    await drainEvents();
  } else if (s.kind === 'admin') {
    const got = await ctl('admin', { op: s.target, table: s.value, data: s.data });
    if (got.status !== 200) throw new Error('관리자 ' + (s.target === 'insert' ? '넣기' : '지우기') + ' (' + s.value + '): ' + ((got.body && got.body.message) || got.status));
  } else if (s.kind === 'run') {
    const got = await invoke(s.value, s.target, s.data, s.target === 'schedule' ? { kind: 'schedule', at: new Date().toISOString() } : { kind: 'webhook' });
    if (got.outcome === 'refused' || got.outcome === 'error') throw new Error(s.target + ' 계기의 함수 ' + s.value + ': ' + got.error);
    await drainEvents();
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
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block', locale: 'ko-KR' });
      await context.route('**/*', (route) => {
        const url = route.request().url();
        if (url.startsWith(job.origin + '/_qa/api/fn/') && job.deno) return screenCall(route).catch((e) => route.fulfill({ status: 500, body: cut(e.message) }));
        return url === job.origin || url.startsWith(job.origin + '/') ? route.continue() : route.abort();
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(cut(e.message)));
      await ctl('feature', { responses: f.responses });
      // 관리자는 앱 화면에 로그인하지 않는다: 관리자 기능은 방문자 화면에서 시작한다 (화면 순서는 as 뒤에만, QaFeatures)
      await ctl('as', { who: f.who === 'member' ? 'A' : 'visitor' });
      const start = (await ctl('log')).body;
      const since = { writes: start.writes.length, calls: start.calls.length, stubs: start.stubs.length };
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
      results.push({ id: f.id, result, detail, stubs: end.stubs.slice(since.stubs) });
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
