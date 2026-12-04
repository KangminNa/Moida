/**
 * agent가 node -e로 돌리는 찍기 스크립트 (ShotBrowser). argv[1]은 job의 JSON:
 * { playwright, chromium, outDir, views, axe(axe.min.js 경로 | null), pages: [{ prefix, url, axe }], diff }.
 * 화면(page)마다 두 크기로 열어 `<prefix><크기>.png`로 찍고, axe가 있으면 접근성 위반(serious · critical)을 센다 (P4).
 * diff면 이번 화면(prefix '')과 앞 버전(prefix 'before-')을 크기마다 견줘 `diff-<크기>.png`(바뀐 곳 빨강)와 바뀐 몫을 낸다.
 * 답은 표준 출력의 JSON 한 개 { views, diffs }
 */
export const SHOT_SCRIPT = String.raw`
const job = JSON.parse(process.argv[1]);
const fs = require('node:fs');
const path = require('node:path');
const cut = (s) => String(s).slice(0, 300);
// Chromium은 TMPDIR 아래에 소켓을 만든다: 작업 자리의 임시 폴더는 경로가 길어 소켓 이름 한도(108자)를 넘으니 /tmp의 짧은 폴더를 쓴다
let short = null;
try {
  short = fs.mkdtempSync('/tmp/moida-shot-');
  process.env.TMPDIR = short;
} catch {}
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
async function a11y(page) {
  if (!job.axe) return [];
  try {
    await page.addScriptTag({ path: job.axe });
    const found = await page.evaluate(async (tags) => {
      const r = await window.axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] });
      return r.violations
        .filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => v.id + ' (' + v.nodes.length + '곳, ' + v.impact + '): ' + v.help + (v.nodes[0] ? ' · 예: ' + v.nodes[0].target.join(' ') : ''));
    }, AXE_TAGS);
    return found.slice(0, 10).map(cut);
  } catch (e) {
    return ['axe를 돌리지 못했어요: ' + cut(e && e.message ? e.message : e)];
  }
}
async function shoot(browser, p, v) {
  const origin = new URL(p.url).origin;
  const context = await browser.newContext({
    viewport: { width: v.width, height: v.height },
    deviceScaleFactor: 1,
    isMobile: v.mobile,
    hasTouch: v.mobile,
    serviceWorkers: 'block',
    locale: 'ko-KR',
  });
  await context.route('**/*', (route) => {
    const url = route.request().url();
    return url === origin || url.startsWith(origin + '/') ? route.continue() : route.abort();
  });
  const page = await context.newPage();
  const errors = [];
  const missing = [];
  page.on('pageerror', (e) => errors.push('오류: ' + cut(e.message)));
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push('콘솔: ' + cut(m.text()));
  });
  page.on('response', (r) => {
    if (r.status() >= 400 && r.url().startsWith(origin + '/')) missing.push(cut(new URL(r.url()).pathname));
  });
  let loadError = null;
  try {
    await page.goto(p.url, { waitUntil: 'load', timeout: 20000 });
    await page.waitForTimeout(1200);
  } catch (e) {
    loadError = cut(e.message);
  }
  // 폰 흉내에서는 넘치는 내용만큼 화면이 넓어지므로(축소해 보임) 정한 폭(v.width)과 비교한다
  const facts = await page.evaluate((width) => {
    const label = (n) => n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (typeof n.className === 'string' && n.className.trim() ? '.' + n.className.trim().split(/\s+/).slice(0, 2).join('.') : '');
    const doc = document.documentElement;
    const body = document.body;
    const wide = [];
    for (const n of document.querySelectorAll('body *')) {
      const r = n.getBoundingClientRect();
      if (r.right > width + 1 && r.width > 0 && getComputedStyle(n).position !== 'fixed') wide.push(label(n) + ' (' + Math.round(r.right) + 'px)');
      if (wide.length >= 5) break;
    }
    const empty = [...((window.__moidaShot && window.__moidaShot.empty) || [])];
    for (const n of document.querySelectorAll('moida-place-list,moida-map,moida-account,moida-rows')) {
      const r = n.getBoundingClientRect();
      if (r.width < 4 || r.height < 4 || !n.firstElementChild) empty.push(label(n));
    }
    return {
      text: ((body && body.innerText) || '').trim().length,
      media: document.querySelectorAll('img,svg,canvas,video,iframe').length,
      overflow: Math.max(0, Math.max(doc.scrollWidth, body ? body.scrollWidth : 0) - width),
      wide,
      empty: empty.slice(0, 10),
    };
  }, v.width).catch((e) => ({ text: 0, media: 0, overflow: 0, wide: [], empty: [], failed: cut(e.message) }));
  const file = path.join(job.outDir, p.prefix + v.name + '.png');
  await page.screenshot({ path: file }).catch((e) => errors.push('찍기: ' + cut(e.message)));
  const found = p.axe && loadError === null ? await a11y(page) : [];
  await context.close();
  return { page: p.prefix, name: v.name, path: file, errors: errors.slice(0, 8), loadError, missing: [...new Set(missing)].slice(0, 10), a11y: found, ...facts };
}
// 앞 버전과 견주기: 겹치는 곳에서 채널 차이 합이 48을 넘으면 바뀐 점(빨강), 한쪽에만 있는 곳도 바뀐 점. 나머지는 흐린 회색
function diff(name) {
  let PNG;
  try {
    PNG = require(path.join(job.playwright, 'lib/utilsBundle.js')).PNG;
  } catch {
    return null;
  }
  const now = path.join(job.outDir, name + '.png');
  const before = path.join(job.outDir, 'before-' + name + '.png');
  if (!PNG || !fs.existsSync(now) || !fs.existsSync(before)) return null;
  const a = PNG.sync.read(fs.readFileSync(now));
  const b = PNG.sync.read(fs.readFileSync(before));
  const width = Math.max(a.width, b.width);
  const height = Math.max(a.height, b.height);
  const out = new PNG({ width, height });
  let changed = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const inA = x < a.width && y < a.height;
      const inB = x < b.width && y < b.height;
      const ia = (y * a.width + x) * 4;
      const ib = (y * b.width + x) * 4;
      let moved = !(inA && inB);
      if (!moved) moved = Math.abs(a.data[ia] - b.data[ib]) + Math.abs(a.data[ia + 1] - b.data[ib + 1]) + Math.abs(a.data[ia + 2] - b.data[ib + 2]) > 48;
      if (moved) {
        changed++;
        out.data[o] = 230; out.data[o + 1] = 30; out.data[o + 2] = 40;
      } else {
        const g = Math.round(190 + (0.3 * a.data[ia] + 0.59 * a.data[ia + 1] + 0.11 * a.data[ia + 2]) * 0.25);
        out.data[o] = g; out.data[o + 1] = g; out.data[o + 2] = g;
      }
      out.data[o + 3] = 255;
    }
  const file = path.join(job.outDir, 'diff-' + name + '.png');
  fs.writeFileSync(file, PNG.sync.write(out));
  return { name, path: file, ratio: width * height === 0 ? 0 : changed / (width * height) };
}
(async () => {
  const { chromium } = require(job.playwright);
  fs.mkdirSync(job.outDir, { recursive: true });
  const browser = await chromium.launch({
    executablePath: job.chromium,
    args: ['--no-sandbox', '--no-proxy-server', '--disable-gpu'],
  });
  const views = [];
  try {
    for (const p of job.pages) for (const v of job.views) views.push(await shoot(browser, p, v));
  } finally {
    await browser.close();
  }
  const diffs = [];
  if (job.diff)
    for (const v of job.views) {
      const d = (() => { try { return diff(v.name); } catch { return null; } })();
      if (d) diffs.push(d);
    }
  process.stdout.write(JSON.stringify({ views, diffs }));
})()
  .catch((e) => process.stdout.write(JSON.stringify({ failed: '브라우저를 띄우지 못했어요: ' + cut(e && e.message ? e.message : e) })))
  .finally(() => short && fs.rmSync(short, { recursive: true, force: true }));
`;
