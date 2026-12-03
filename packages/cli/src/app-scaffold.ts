// moida app new가 만드는 뼈대 (docs/스토어.md 15장, skills/moida-make/references/app-rules.md의 "폴더").
// 화면의 모양은 담지 않는다: 토큰 · 데이터 읽기 · 모듈 쓰는 예만 두고, 디자인은 design.md대로 앱마다 새로 만든다.
export class AppScaffold {
  /** 빌드 도구 (Vite 하나, 2026-11-28 사용자 결정). 판은 정확히 고정한다 */
  static readonly VITE = '6.3.5';
  /** 앱 동작 테스트 (Playwright Test, CI의 e2e). CI 이미지 판과 같아야 한다 */
  static readonly PLAYWRIGHT = '1.52.0';

  private constructor(
    /** 폴더 기준 이름 → 내용 */
    readonly files: ReadonlyMap<string, string>,
  ) {}

  /** name: 앱 이름, uses: 붙일 모듈(플러그인 이름), vite: 빌드하는 앱인가 */
  static of(name: string, uses: readonly string[], vite: boolean): AppScaffold {
    const files = new Map<string, string>();
    const src = vite ? 'src/' : '';
    files.set('moida.json', AppScaffold.manifest(uses));
    files.set('design.md', AppScaffold.design(name));
    files.set('index.html', AppScaffold.html(name, uses, vite));
    files.set(`${src}tokens.css`, AppScaffold.TOKENS);
    files.set(`${src}app.css`, AppScaffold.STYLE);
    files.set(vite ? 'src/main.js' : 'app.js', AppScaffold.script(uses, vite));
    if (vite) {
      files.set('vite.config.js', AppScaffold.VITE_CONFIG);
      files.set('package.json', AppScaffold.pkg(name));
      files.set('.gitignore', 'node_modules\ndist\n');
      files.set('.forgejo/workflows/ci.yml', AppScaffold.CI);
      files.set('playwright.config.js', AppScaffold.PLAYWRIGHT_CONFIG);
    }
    return new AppScaffold(files);
  }

  private static manifest(uses: readonly string[]): string {
    const raw: Record<string, unknown> = { moida: 1, render: 'static' };
    if (uses.length > 0) raw.modules = Object.fromEntries(uses.map((u) => [u, {}]));
    return `${JSON.stringify(raw, null, 2)}\n`;
  }

  private static design(name: string): string {
    return `# ${name} 디자인 문서

에이전트와 사람이 이 앱을 같은 모양으로 고치는 기준이다 (skills/moida-make/references/design-research.md).

## 한 줄
(누가 · 무엇을 · 어떤 느낌으로 쓰는 앱인지)

## 참고한 곳
- (같은 분야의 잘 만든 화면 주소)
- (둘 이상)

## 방향
(분위기 · 정보 밀도 · 글꼴 · 움직임)

## 토큰
tokens.css의 :root가 원본이다. 화면 CSS는 var(--이름)만 쓴다.
`;
  }

  private static html(name: string, uses: readonly string[], vite: boolean): string {
    const css = vite
      ? ''
      : '<link rel="stylesheet" href="tokens.css">\n<link rel="stylesheet" href="app.css">\n';
    const js = vite
      ? '<script type="module" src="./src/main.js"></script>'
      : '<script src="app.js"></script>';
    const mail = uses.includes('email')
      ? `\n  <form class="subscribe" id="subscribe">
    <label>소식 받기 <input type="email" name="email" required autocomplete="email"></label>
    <button>구독</button>
    <p class="muted" id="subscribe-note" aria-live="polite"></p>
  </form>`
      : '';
    const map = uses.includes('map') ? '\n  <div class="map" id="map"></div>' : '';
    return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name}</title>
${css}</head>
<body>
<main class="screen">
  <h1 id="title">${name}</h1>
  <ul class="list" id="posts"></ul>${map}${mail}
</main>
<script src="_/moida.js"></script>
${js}
</body>
</html>
`;
  }

  private static script(uses: readonly string[], vite: boolean): string {
    const head = vite ? "import './tokens.css';\nimport './app.css';\n\n" : '';
    const map = uses.includes('map')
      ? `
// 지도 모듈 (moida.json의 modules.map, references/app-code.md "지도"): 좌표를 모르면 주소를 넘긴다
const places = [{ address: '서울 중구 세종대로 110', name: '서울시청' }];
moida.map.create('#map', { places }).catch(() => document.getElementById('map').remove());
`
      : '';
    const mail = uses.includes('email')
      ? `
// 메일 모듈 (moida.json의 modules.email): 구독은 받은 사람이 메일로 한 번 더 확인해야 된다
const form = document.getElementById('subscribe');
form?.addEventListener('submit', async (event) => {
  event.preventDefault();
  const note = document.getElementById('subscribe-note');
  try {
    await moida.mail.subscribe(new FormData(form).get('email'));
    note.textContent = '확인 메일을 보냈어요';
  } catch (error) {
    note.textContent = error.message;
  }
});
`
      : '';
    return `${head}// 데이터는 moida.js로만 읽는다 (서버 주소를 직접 부르지 않는다, references/app-rules.md)
const page = window.moida ? window.moida.page : {};
document.title = page.title || document.title;
const posts = document.getElementById('posts');
for (const post of page.posts || []) {
  const li = document.createElement('li');
  const a = document.createElement('a');
  a.href = post.url;
  a.textContent = post.title;
  li.append(a);
  posts.append(li);
}
${map}${mail}`;
  }

  private static readonly TOKENS =
    `/* 이 앱의 토큰: 값은 여기에만 두고 화면 CSS는 var(--이름)만 쓴다 (design.md의 토큰) */
:root {
  --bg: #ffffff;
  --fg: #1b1b1f;
  --muted: #6b6b73;
  --accent: #3b5bdb;
  --font: "Pretendard Variable", Pretendard, system-ui, sans-serif;
  --gap: 16px;
  --radius: 8px;
  color-scheme: light dark;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #111114;
    --fg: #f2f2f4;
    --muted: #a0a0a8;
    --accent: #8ea2ff;
  }
}
`;

  private static readonly STYLE = `* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--fg); font: 1rem/1.7 var(--font); }
.screen { max-width: 720px; margin: 0 auto; padding: var(--gap); }
.list { padding: 0; list-style: none; }
.muted { color: var(--muted); }
.map { height: 360px; border-radius: var(--radius); }
a { color: var(--accent); }
`;

  private static readonly VITE_CONFIG = `import { copyFileSync, existsSync } from 'node:fs';
import { defineConfig } from 'vite';

// base './': 앱은 /<앱>/ 아래에서 열리므로 주소는 모두 상대 주소다 (references/app-rules.md)
// moida.json · design.md는 폴더 맨 위에 두고 빌드한 dist/로 복사한다
export default defineConfig({
  base: './',
  build: { outDir: 'dist', emptyOutDir: true },
  plugins: [
    {
      name: 'moida-files',
      closeBundle() {
        for (const file of ['moida.json', 'design.md'])
          if (existsSync(file)) copyFileSync(file, \`dist/\${file}\`);
      },
    },
  ],
});
`;

  /**
   * 앱 저장소의 CI (Moida 2 S2 코드 공장, docs/운영.md 8.2): PR마다 빌드 · 테스트(있으면) · Playwright Test(tests/가 있으면) · 비밀값 검사(gitleaks).
   * 앱 규칙 검사(moida app check)는 배포(moida app deploy)와 칸 러너가 한다: CI 이미지에 Moida CLI가 없다.
   * Forgejo Actions(GitHub Actions와 같은 문법)용. 승인 = 머지는 이 검사가 통과한 PR만 한다 (code-github의 MergeJob).
   * 미리 보기 주소는 CI가 커밋 상태(context에 preview가 든 것)의 target_url로 남기면 승인 카드에 실린다 (docs/코드작업.md).
   * 러너의 이름표(runs-on)와 이미지 판은 내 Forgejo 러너 설정에 맞춘다 (docker-compose.forge.yml)
   */
  private static readonly CI = `name: ci
on: [pull_request]
jobs:
  build:
    runs-on: docker
    container: node:24
    steps:
      - uses: actions/checkout@v4
      - run: npm install
      - run: npm run build
      - run: npm test --if-present
  e2e:
    runs-on: docker
    container: mcr.microsoft.com/playwright:v${AppScaffold.PLAYWRIGHT}-noble
    steps:
      - uses: actions/checkout@v4
      - run: npm install
      - run: npm run build
      - run: if [ -d tests ]; then npx playwright test; else echo "tests/ 없음"; fi
  secrets:
    runs-on: docker
    container: ghcr.io/gitleaks/gitleaks:latest
    steps:
      - uses: actions/checkout@v4
      - run: gitleaks dir . --redact --no-banner
`;

  /** 앱 동작 테스트 (skills/moida-make/references/app-tests.md): 빌드한 dist/를 띄워 데스크톱 · 폰 크기로 */
  private static readonly PLAYWRIGHT_CONFIG =
    `import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests',
  use: { baseURL: 'http://127.0.0.1:4173' },
  webServer: { command: 'npx vite preview --host 127.0.0.1 --port 4173', port: 4173 },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
});
`;

  private static pkg(name: string): string {
    const raw = {
      name,
      private: true,
      type: 'module',
      scripts: {
        dev: 'vite',
        build: 'vite build',
        check: 'moida app check .',
        e2e: 'playwright test',
      },
      devDependencies: { vite: AppScaffold.VITE, '@playwright/test': AppScaffold.PLAYWRIGHT },
    };
    return `${JSON.stringify(raw, null, 2)}\n`;
  }
}
