'use strict';
// 앱 코드 규칙 검사 (skills/moida-make/references/app-rules.md, docs/스토어.md 15장). 규칙은 이 파일 하나이고 세 곳이 같은 것을 쓴다:
//   서버(올릴 때 · AppCodeRulesPolicy, 오류가 있으면 422) · 러너(만들기 일 끝에 · AppRulesCheck, 오류면 AI에게 한 번 더)
//   · CLI(moida app check · moida app deploy 앞). 스킬 폴더 밖에 둔다: 콘솔에서 고치는 스킬 버전이 검사를 바꾸지 못하게
//
//   node app-check.cjs <폴더> [--json]
//
// 폴더에 vite.config가 있으면 빌드한 폴더(dist/)를 검사하고, 설정의 base도 본다.
// 결과: 어긋난 곳 [{ level: 'error' | 'warn', rule, file, message }]. 오류(꼭 지킬 것)가 있으면 종료 코드 1, 경고(권장)만이면 0.
// 바깥 패키지 없이 node 내장 모듈만 쓴다 (서버 · 러너 이미지(/app/packages/app-rules) · 내 컴퓨터 어디서나 돈다).
const { existsSync, readFileSync, readdirSync, statSync } = require('node:fs');
const { join, relative, sep } = require('node:path');

const MB = 1024 * 1024;
/** 묶음 한도 (서버의 AppCodeBundle · PageFiles, 러너의 AppCodeCheck와 같은 값) */
const LIMITS = { files: 500, bytes: 20 * MB, html: MB, depth: 6, path: 300, part: 120, image: MB };
/** 글로 읽어 검사하는 파일 */
const TEXT = /\.(html?|css|m?js|json|md)$/i;
const HTML = /\.html?$/i;
const STYLE = /\.css$/i;
const SCRIPT = /\.m?js$/i;
const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg)$/i;
const VITE = ['vite.config.js', 'vite.config.mjs', 'vite.config.ts', 'vite.config.mts'];
/** 추적 · 광고 코드의 호스트. 선언서의 hosts에 적어도 쓸 수 없다 */
const TRACKERS = [
  'googletagmanager.com',
  'google-analytics.com',
  'googleadservices.com',
  'googlesyndication.com',
  'doubleclick.net',
  'connect.facebook.net',
  'static.hotjar.com',
  'clarity.ms',
  'analytics.tiktok.com',
  'wcs.naver.net',
  't1.kakaocdn.net/kakao_js_sdk/v1/kakao.track',
  'cdn.amplitude.com',
  'cdn.segment.com',
  'cdn.mxpnl.com',
  'plausible.io',
];

/**
 * 묶음 전체의 검사. files: [{ name, size, text }] (text는 TEXT 파일의 글, 못 읽었으면 null).
 * only: 이 이름의 파일만 파일마다의 규칙을 본다 (러너: AI가 이번에 낸 파일만. 앞 버전의 파일을 다시 따지지 않는다)
 */
function check(files, only) {
  const problems = [];
  const add = (level, rule, file, message) => problems.push({ level, rule, file, message });
  bundleRules(files, add);
  const hosts = manifestHosts(files, add);
  for (const f of files) {
    if (only && !only.has(f.name)) continue;
    // 앱 함수(functions/)는 브라우저가 아니라 함수 칸에서 돈다 (docs/앱함수.md): 화면 규칙을 대지 않는다
    if (f.name.startsWith('functions/')) continue;
    if (IMAGE.test(f.name) && f.size > LIMITS.image)
      add('warn', 'image-size', f.name, '그림이 1MB를 넘어요: 폰에서 느려요 (줄이거나 WebP로)');
    if (typeof f.text !== 'string') continue;
    if (HTML.test(f.name)) htmlRules(f, hosts, add);
    if (STYLE.test(f.name)) styleRules(f.name, f.text, add);
    if (SCRIPT.test(f.name)) scriptRules(f.name, f.text, hosts, add);
  }
  return problems;
}

/** 묶음 하나의 규칙: 첫 화면 · 한도 · 이름 · 디자인 문서 · 토큰 */
function bundleRules(files, add) {
  const names = new Set(files.map((f) => f.name));
  if (!names.has('index.html')) add('error', 'entry', '', 'index.html이 없어요 (앱의 첫 화면)');
  if (files.length > LIMITS.files)
    add('error', 'limits', '', `파일은 ${LIMITS.files}개까지예요 (모두 ${files.length}개)`);
  if (files.reduce((sum, f) => sum + f.size, 0) > LIMITS.bytes)
    add('error', 'limits', '', '파일은 합쳐 20MB까지예요');
  for (const f of files) {
    const parts = f.name.split('/');
    if (
      f.name.length > LIMITS.path ||
      parts.length > LIMITS.depth ||
      parts.some((p) => p === '' || p.startsWith('.') || p.length > LIMITS.part)
    )
      add('error', 'name', f.name, '쓸 수 없는 이름이에요 (여섯 마디 · 300자까지, 숨김 파일 없이)');
    if (HTML.test(f.name) && f.size > LIMITS.html)
      add('error', 'limits', f.name, 'HTML 파일 하나는 1MB까지예요');
  }
  if (!names.has('design.md'))
    add(
      'warn',
      'design-doc',
      '',
      'design.md가 없어요 (이 앱의 디자인 문서: 다음 사람이 같은 모양으로 고친다)',
    );
  const styles = files.filter((f) => STYLE.test(f.name) && typeof f.text === 'string');
  if (styles.length > 0 && !styles.some((f) => /:root\s*{[^}]*--[\w-]+\s*:/.test(f.text)))
    add(
      'warn',
      'tokens',
      '',
      '토큰이 없어요: tokens.css의 :root에 색 · 글꼴 · 간격을 --이름으로 두고 화면은 var(--이름)만',
    );
}

/** moida.json의 hosts (바깥 스크립트 · 글꼴 · 요청을 여는 목록, CSP와 같다). 읽지 못하면 오류 */
function manifestHosts(files, add) {
  const manifest = files.find((f) => f.name === 'moida.json');
  if (!manifest || typeof manifest.text !== 'string') return [];
  try {
    const raw = JSON.parse(manifest.text);
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
      throw new Error('객체가 아님');
    return Array.isArray(raw.hosts) ? raw.hosts.filter((h) => typeof h === 'string') : [];
  } catch {
    add('error', 'manifest', 'moida.json', 'moida.json이 JSON 객체가 아니에요');
    return [];
  }
}

function htmlRules(f, hosts, add) {
  const text = f.text;
  if (/<base\s[^>]*href\s*=/i.test(text))
    add('error', 'base', f.name, '<base>를 직접 넣지 않아요 (웹이 넣는다)');
  for (const m of text.matchAll(/\s(?:src|href|action|poster)\s*=\s*["']([^"']*)["']/gi))
    if (rootPath(m[1]))
      add('error', 'relative', f.name, `/로 시작하는 주소예요: ${m[1]} (상대 주소로)`);
  for (const m of text.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi))
    outside(f.name, m[1], hosts, add);
  for (const m of text.matchAll(/<link\b[^>]*>/gi))
    if (/rel\s*=\s*["']?(stylesheet|modulepreload|preload)/i.test(m[0])) {
      const href = /href\s*=\s*["']([^"']+)["']/i.exec(m[0]);
      if (href) outside(f.name, href[1], hosts, add);
    }
  for (const m of text.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi))
    styleRules(f.name, m[1], add);
  for (const m of text.matchAll(/<script\b(?![^>]*\bsrc)[^>]*>([\s\S]*?)<\/script>/gi))
    scriptRules(f.name, m[1], hosts, add);
  trackers(f.name, text, add);
  if (/<html\b|<head\b/i.test(text) && !/<meta\b[^>]*name\s*=\s*["']?viewport/i.test(text))
    add(
      'warn',
      'viewport',
      f.name,
      '<meta name="viewport" content="width=device-width, initial-scale=1">이 없어요 (폰 폭)',
    );
  const noAlt = [...text.matchAll(/<img\b[^>]*>/gi)].filter((m) => !/\salt\s*=/i.test(m[0]));
  if (noAlt.length > 0)
    add('warn', 'alt', f.name, `alt 없는 그림 ${noAlt.length}개 (꾸밈 그림은 alt="")`);
}

function styleRules(file, text, add) {
  for (const m of text.matchAll(/url\(\s*["']?([^"')]+)/gi))
    if (rootPath(m[1]))
      add('error', 'relative', file, `/로 시작하는 주소예요: ${m[1]} (상대 주소로)`);
  if (file.split('/').pop() === 'tokens.css') return;
  // 토큰 정의(--이름: 값)의 줄은 빼고 센다: 빌드하면 tokens.css가 한 파일로 합쳐진다
  const used = text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/[;{}]/)
    .filter((decl) => !/^\s*--[\w-]+\s*:/.test(decl))
    .join(';');
  const colors = used.match(/(?<![\w(&-])#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|lab|lch)\(/gi);
  if (colors)
    add(
      'warn',
      'raw-color',
      file,
      `토큰 밖의 색 ${colors.length}곳: var(--이름)으로 (색은 tokens.css에만)`,
    );
}

function scriptRules(file, text, hosts, add) {
  if (/["'`](?:\.{0,2}\/)*api\/[^"'`]*["'`]/.test(text))
    add(
      'error',
      'server-api',
      file,
      '서버 API를 직접 부르지 않아요: moida.js(moida.data · moida.from · 모듈)로',
    );
  for (const m of text.matchAll(/\b(?:fetch|import)\s*\(\s*["'`](\/[^"'`]*)["'`]/g))
    if (rootPath(m[1]) && !m[1].startsWith('/api/'))
      add('error', 'relative', file, `/로 시작하는 주소예요: ${m[1]} (상대 주소로)`);
  for (const m of text.matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["'`]((?:https?:)?\/\/[^"'`]+)["'`]/g))
    outside(file, m[1], hosts, add);
  trackers(file, text, add);
}

/** 바깥 스크립트 · 스타일: moida.json의 hosts에 적은 호스트만 (CSP와 같은 목록) */
function outside(file, url, hosts, add) {
  const host = /^(?:https?:)?\/\/([^/:?#]+)/i.exec(url)?.[1]?.toLowerCase();
  if (!host) return;
  if (!/^https:/i.test(url) && !url.startsWith('//'))
    add('error', 'https', file, `https가 아닌 바깥 파일이에요: ${url}`);
  if (!hosts.some((h) => h.toLowerCase() === host))
    add(
      'error',
      'host',
      file,
      `moida.json의 hosts에 없는 바깥 파일이에요: ${host} (hosts에 적거나 묶음에 넣기)`,
    );
}

function trackers(file, text, add) {
  for (const t of TRACKERS)
    if (text.includes(t)) add('error', 'tracker', file, `추적 · 광고 코드는 넣지 않아요: ${t}`);
}

/** 앱 밖(사이트의 뿌리)을 가리키는 주소: /로 시작하고 //(바깥 주소)가 아니다 */
function rootPath(url) {
  const u = url.trim();
  return u.startsWith('/') && !u.startsWith('//');
}

/**
 * 폴더 하나 읽기. vite.config가 있으면 빌드한 dist/를 묶음으로 보고 설정의 base를 본다.
 * 돌려주는 것: { root: 묶음 폴더, files, problems: 폴더만의 어긋난 곳 }
 */
function readFolder(dir) {
  const problems = [];
  const vite = VITE.find((name) => existsSync(join(dir, name)));
  let root = dir;
  if (vite) {
    const config = readFileSync(join(dir, vite), 'utf8');
    if (!/\bbase\s*:\s*["']\.\/["']/.test(config))
      problems.push({
        level: 'error',
        rule: 'vite-base',
        file: vite,
        message: "Vite의 base를 './'로 (상대 주소)",
      });
    if (!existsSync(join(dir, 'src', 'tokens.css')))
      problems.push({
        level: 'warn',
        rule: 'tokens',
        file: 'src/tokens.css',
        message: '토큰 파일이 없어요 (src/tokens.css)',
      });
    root = join(dir, 'dist');
    if (!existsSync(root)) {
      problems.push({
        level: 'error',
        rule: 'build',
        file: 'dist',
        message: '빌드한 폴더(dist/)가 없어요: npm run build 뒤에',
      });
      return { root, files: [], problems };
    }
  }
  const files = [];
  const walk = (folder) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'node_modules' && !(entry.name.startsWith('.') && folder === root))
          walk(path);
        continue;
      }
      if (!entry.isFile()) continue;
      const name = relative(root, path).split(sep).join('/');
      if (/(^|\/)(\.DS_Store|Thumbs\.db)$/.test(name)) continue;
      const size = statSync(path).size;
      const text = TEXT.test(name) && size <= LIMITS.html ? readFileSync(path, 'utf8') : null;
      files.push({ name, size, text });
    }
  };
  walk(root);
  return { root, files, problems };
}

/** 폴더 검사: 폴더만의 것 + 묶음 규칙 */
function checkFolder(dir) {
  const { root, files, problems } = readFolder(dir);
  return {
    root,
    problems: [...problems, ...(files.length > 0 || problems.length === 0 ? check(files) : [])],
  };
}

/** 사람이 읽는 줄 */
function lines(problems) {
  return problems.map(
    (p) =>
      `${p.level === 'error' ? '오류' : '경고'} ${p.file ? `${p.file}: ` : ''}${p.message} [${p.rule}]`,
  );
}

module.exports = { LIMITS, TRACKERS, check, readFolder, checkFolder, lines };

if (require.main === module) {
  const dir = process.argv[2];
  if (!dir) {
    console.error('쓰는 법: node app-check.cjs <폴더> [--json]');
    process.exit(2);
  }
  const { problems } = checkFolder(dir);
  if (process.argv.includes('--json'))
    console.log(JSON.stringify({ ok: !problems.some((p) => p.level === 'error'), problems }));
  else console.log(problems.length === 0 ? '규칙에 맞아요' : lines(problems).join('\n'));
  process.exit(problems.some((p) => p.level === 'error') ? 1 : 0);
}
