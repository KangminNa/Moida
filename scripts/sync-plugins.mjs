// 들어 있는 플러그인의 웹 화면을 웹 앱 안으로 옮기고, 콘솔 메뉴 목록을 만든다.
//
//   node scripts/sync-plugins.mjs
//
// 들어 있는 플러그인(plugins/ 안 전부)의 화면을 넣는다. 켜졌는지는 그릴 때 서버에 묻기 때문에
// 켜고 끌 때 웹을 다시 빌드하지 않는다. 새 플러그인을 넣었을 때만 다시 실행된다(웹 시작·빌드 때 자동).
//
// 결과: apps/web/app/_plugins/installed/<이름>/…  (복사본, git에 올리지 않음)
//       apps/web/app/_plugins/packages.generated.ts (기능 패키지의 콘솔 메뉴와 화면, 자동 생성)
// 화면 자리(web) · 앱 라이브러리(client) · 앱 관리 탭(app.tab)은 2026-12-05 S9에 앱과 함께 없앴다 (플러그인 API 0.28)
// 목록 파일의 자세한 검사는 서버가 시작할 때 한다. 여기서는 웹에 필요한 것만 본다.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const root = resolve(dirname(new URL(import.meta.url).pathname), '..');
const pluginsDir = join(root, 'plugins');
const target = join(root, 'apps/web/app/_plugins');
const installed = join(target, 'installed');

// 목록 파일은 moida-plugin.json, 없으면 옛 이름 cairn-plugin.json (2026-11-28 이름 cairn → moida 전의 플러그인, 서버 PluginManifest.fileIn과 같다)
const manifestOf = (dir) =>
  ['moida-plugin.json', 'cairn-plugin.json'].map((f) => join(dir, f)).find((f) => existsSync(f));
const names = readdirSync(pluginsDir)
  .filter((n) => manifestOf(join(pluginsDir, n)))
  .sort();

rmSync(installed, { recursive: true, force: true });
mkdirSync(installed, { recursive: true });

const packages = [];
const pageImports = [];
for (const name of names) {
  const dir = join(pluginsDir, name);
  const manifestFile = manifestOf(dir);
  if (!manifestFile) throw new Error(`플러그인 ${name}의 목록 파일이 없어요: ${dir}`);
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  if (manifest.name !== name)
    throw new Error(`폴더 이름(${name})과 플러그인 이름(${manifest.name})이 달라요`);
  const menu = manifest.menu ?? null;
  if (!menu) continue;
  cpSync(join(dir, 'web'), join(installed, name), { recursive: true });
  const id = `Page${pageImports.length}`;
  const fileOf = (path) =>
    String(path)
      .replace(/^web\//, '')
      .replace(/\.tsx?$/, '');
  pageImports.push(`import ${id} from './installed/${name}/${fileOf(menu.page)}';`);
  // 옆 칸 화면 (menu.aside, 플러그인 API 0.29 콘솔 U2): 독의 칸으로 어느 화면에서든 오른쪽에 연다
  const aside = menu.aside ? `Aside${id.slice(4)}` : null;
  if (aside) pageImports.push(`import ${aside} from './installed/${name}/${fileOf(menu.aside)}';`);
  packages.push(
    `{ plugin: '${name}', group: ${JSON.stringify(String(menu.group ?? ''))}, name: ${JSON.stringify(String(menu.name ?? name))}, icon: ${JSON.stringify(String(menu.icon ?? 'plug'))}, Page: ${id}${aside ? `, Aside: ${aside}` : ''} }`,
  );
}

// 예전 자동 생성 파일 (2026-12-05 S9 전): 남아 있으면 지운다
for (const old of ['slots.generated.ts', 'clients.generated.ts', 'appTabs.generated.ts'])
  rmSync(join(target, old), { force: true });
writeFileSync(
  join(target, 'packages.generated.ts'),
  `// 자동 생성 파일: scripts/sync-plugins.mjs가 만든다. 직접 고치지 않는다.
// 기능 패키지의 콘솔 메뉴와 화면 (목록 파일 menu). 켜졌는지는 콘솔이 서버에 묻는다
import type { PackageEntry } from './package-types';
${pageImports.join('\n')}

export const PACKAGES: readonly PackageEntry[] = [
${packages.map((p) => `  ${p},`).join('\n')}
];
`,
);
console.log(`플러그인 화면 준비: ${names.length ? names.join(', ') : '(플러그인 없음)'}`);
