// 들어 있는 플러그인의 웹 화면을 웹 앱 안으로 옮기고, 화면 자리 목록을 만든다.
//
//   node scripts/sync-plugins.mjs
//
// 들어 있는 플러그인(plugins/ 안 전부)의 화면을 넣는다. 켜졌는지는 그릴 때 서버에 묻기 때문에
// 켜고 끌 때 웹을 다시 빌드하지 않는다. 새 플러그인을 넣었을 때만 다시 실행된다(웹 시작·빌드 때 자동).
//
// 결과: apps/web/app/_plugins/installed/<이름>/…  (복사본, git에 올리지 않음)
//       apps/web/app/_plugins/slots.generated.ts   (자동 생성, git에 올리지 않음)
//       apps/web/app/_plugins/packages.generated.ts (기능 패키지의 콘솔 메뉴와 화면, 자동 생성)
//       apps/web/app/_plugins/clients.generated.ts  (앱 라이브러리에 붙는 브라우저 스크립트, 목록 파일 client.file, 자동 생성)
//       apps/web/app/_plugins/appTabs.generated.ts  (앱 관리에 더하는 탭, 목록 파일 app.tab, 2026-12-01, 자동 생성)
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

const imports = [];
const slots = new Map();
const packages = [];
const pageImports = [];
const clients = [];
const appTabs = [];
for (const name of names) {
  const dir = join(pluginsDir, name);
  const manifestFile = manifestOf(dir);
  if (!manifestFile) throw new Error(`플러그인 ${name}의 목록 파일이 없어요: ${dir}`);
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  if (manifest.name !== name)
    throw new Error(`폴더 이름(${name})과 플러그인 이름(${manifest.name})이 달라요`);
  // 앱 라이브러리 (2026-11-28): 켜졌는지는 moida.js를 줄 때 서버에 묻는다. 여기서는 글자만 담는다
  if (typeof manifest.client?.file === 'string')
    clients.push(
      `{ plugin: '${name}', source: ${JSON.stringify(readFileSync(join(dir, manifest.client.file), 'utf8'))} }`,
    );
  const web = manifest.web ?? {};
  const menu = manifest.menu ?? null;
  const tab = manifest.app?.tab ?? null;
  if (Object.keys(web).length === 0 && !menu && !tab) continue;
  cpSync(join(dir, 'web'), join(installed, name), { recursive: true });
  if (tab) {
    const id = `Tab${appTabs.length}`;
    pageImports.push(
      `import ${id} from './installed/${name}/${String(tab.page)
        .replace(/^web\//, '')
        .replace(/\.tsx?$/, '')}';`,
    );
    appTabs.push(
      `{ plugin: '${name}', name: ${JSON.stringify(String(tab.name ?? name))}, Page: ${id} }`,
    );
  }
  if (menu) {
    const id = `Page${pageImports.length}`;
    pageImports.push(
      `import ${id} from './installed/${name}/${String(menu.page)
        .replace(/^web\//, '')
        .replace(/\.tsx?$/, '')}';`,
    );
    packages.push(
      `{ plugin: '${name}', group: ${JSON.stringify(String(menu.group ?? ''))}, name: ${JSON.stringify(String(menu.name ?? name))}, icon: ${JSON.stringify(String(menu.icon ?? 'plug'))}, Page: ${id} }`,
    );
  }
  for (const [slot, file] of Object.entries(web)) {
    const id = `P${imports.length}`;
    const path = `./installed/${name}/${String(file)
      .replace(/^web\//, '')
      .replace(/\.tsx?$/, '')}`;
    imports.push(`import ${id} from '${path}';`);
    if (!slots.has(slot)) slots.set(slot, []);
    slots.get(slot).push(`{ plugin: '${name}', Component: ${id} }`);
  }
}

const body = [...slots]
  .map(([slot, entries]) => `  '${slot}': [${entries.join(', ')}],`)
  .join('\n');
writeFileSync(
  join(target, 'slots.generated.ts'),
  `// 자동 생성 파일: scripts/sync-plugins.mjs가 만든다. 직접 고치지 않는다.
import type { SlotEntry } from './slot-types';
${imports.join('\n')}

export const SLOTS: Readonly<Record<string, readonly SlotEntry[]>> = {
${body}
};
`,
);
writeFileSync(
  join(target, 'packages.generated.ts'),
  `// 자동 생성 파일: scripts/sync-plugins.mjs가 만든다. 직접 고치지 않는다.
// 기능 패키지의 콘솔 메뉴와 화면 (목록 파일 menu). 켜졌는지는 콘솔이 서버에 묻는다
import type { PackageEntry } from './package-types';
${pageImports.filter((i) => /^import Page/.test(i)).join('\n')}

export const PACKAGES: readonly PackageEntry[] = [
${packages.map((p) => `  ${p},`).join('\n')}
];
`,
);
writeFileSync(
  join(target, 'appTabs.generated.ts'),
  `// 자동 생성 파일: scripts/sync-plugins.mjs가 만든다. 직접 고치지 않는다.
// 앱 관리에 더하는 플러그인 탭 (목록 파일 app.tab). 켜졌는지는 콘솔이 서버에 묻는다
import type { AppTabEntry } from './package-types';
${pageImports.filter((i) => /^import Tab/.test(i)).join('\n')}

export const APP_TABS: readonly AppTabEntry[] = [
${appTabs.map((t) => `  ${t},`).join('\n')}
];
`,
);
writeFileSync(
  join(target, 'clients.generated.ts'),
  `// 자동 생성 파일: scripts/sync-plugins.mjs가 만든다. 직접 고치지 않는다.
// 플러그인이 앱 라이브러리(moida.js)에 붙이는 브라우저 스크립트 (목록 파일 client.file). 켜졌는지는 moida.js를 줄 때 서버에 묻는다
import type { PluginClientSource } from './client-types';

export const CLIENTS: readonly PluginClientSource[] = [
${clients.map((c) => `  ${c},`).join('\n')}
];
`,
);
console.log(`플러그인 화면 준비: ${names.length ? names.join(', ') : '(플러그인 없음)'}`);
