// 허브 core를 앱에 실을 꼴로 만든다 (H1b, docs/허브.md 8h장).
// dist/ = 컴파일한 JS + l2-prompt.md · pilot-prompt.md · page-prompt.md · api-prompt.md · watch-prompt.md + node_modules/@moida/transcript(세션 찾기 · 보내기, T6) · secrets(비밀값 가리기) + 빌드 · 테스트 격리 라이브러리(8f-2장). 앱 껍데기가 dist/를 core/로 싣는다
import { execFileSync } from 'node:child_process';
import { cpSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
rmSync(dist, { recursive: true, force: true });
execFileSync(
  process.execPath,
  [join(root, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.build.json'],
  {
    cwd: root,
    stdio: 'inherit',
  },
);
// 빠른 모델의 지시문은 서버 러너와 같은 글 (skills/moida-runner/references/prompts-hub-l2.md, T2)
cpSync(
  join(root, '../../skills/moida-runner/references/prompts-hub-l2.md'),
  join(dist, 'l2-prompt.md'),
);
// 화면을 보며 다루는 모델의 지시문 (V1, docs/허브.md 5m장)
cpSync(
  join(root, '../../skills/moida-runner/references/prompts-hub-pilot.md'),
  join(dist, 'pilot-prompt.md'),
);
// Chrome 직접 연결: 페이지를 글로 보며 다루는 모델의 지시문 (docs/허브.md 8n장)
cpSync(
  join(root, '../../skills/moida-runner/references/prompts-hub-page.md'),
  join(dist, 'page-prompt.md'),
);
// 이름 없는 아이콘의 이름을 짐작하는 모델의 지시문 (docs/허브.md 8n-3장)
cpSync(
  join(root, '../../skills/moida-runner/references/prompts-hub-icons.md'),
  join(dist, 'icons-prompt.md'),
);
// 사이트의 요청이 읽기만 하는지 보는 모델의 지시문 (docs/허브.md 8o장)
cpSync(
  join(root, '../../skills/moida-runner/references/prompts-hub-api.md'),
  join(dist, 'api-prompt.md'),
);
// 지켜보는 메신저 창을 읽는 지시문 (V5b, docs/허브.md 5z-3장)
cpSync(
  join(root, '../../skills/moida-runner/references/prompts-hub-watch.md'),
  join(dist, 'watch-prompt.md'),
);
// CLI · 서버와 함께 쓰는 패키지: 세션 찾기 · 이어 보내기(T6) · 비밀값 가리기(러너도 여기서 찾는다).
// TS 소스 패키지라 JS로 빌드해 main을 dist로 (서버 이미지와 같은 방법)
for (const name of ['transcript', 'secrets']) {
  const out = join(dist, 'node_modules/@moida', name);
  execFileSync(
    process.execPath,
    [
      join(root, 'node_modules/typescript/bin/tsc'),
      '-p',
      'tsconfig.build.json',
      '--outDir',
      join(out, 'dist'),
    ],
    { cwd: join(root, '../../packages', name), stdio: 'inherit' },
  );
  writeFileSync(
    join(out, 'package.json'),
    `${JSON.stringify({ name: `@moida/${name}`, private: true, main: 'dist/index.js' }, null, 2)}\n`,
  );
}
// gitleaks의 규칙을 옮겨 쓴다 (MIT)
cpSync(
  join(root, '../../packages/secrets/gitleaks/LICENSE'),
  join(dist, 'node_modules/@moida/secrets/gitleaks-LICENSE'),
);
// 빌드 · 테스트 격리 (docs/허브.md 8f-2장): 라이브러리와 그 의존성을 JS · 라이선스만 싣는다.
// Linux의 apply-seccomp는 실행 파일이라 함께, Windows용(srt-win) · 소스는 싣지 않는다
const fence = realpathSync(join(root, 'node_modules/@anthropic-ai/sandbox-runtime'));
const SKIP = /\/(srt-win|java-proxy-agent|seccomp-src|src|test|tests|\.bin)(\/|$)/;
const KEEP = /(\.(js|cjs|mjs)|\/package\.json|\/LICENSE(\.\w+)?|\/apply-seccomp)$/;
for (const [name, from] of [
  ['@anthropic-ai/sandbox-runtime', fence],
  ...['@pondwader/socks5-server', 'commander', 'node-forge', 'zod'].map((dep) => [
    dep,
    realpathSync(join(fence, '../..', dep)),
  ]),
])
  cpSync(from, join(dist, 'node_modules', name), {
    recursive: true,
    filter: (path) => {
      const at = path.slice(from.length).replaceAll('\\', '/');
      return !SKIP.test(at) && (statSync(path).isDirectory() || KEEP.test(at));
    },
  });
// 앱 안의 Moda (M2, docs/허브.md 5h): 러너를 dist/runner로, 러너 스킬을 dist/skills로 싣는다 (ModaRunner.bundled).
// 러너는 node: 모듈과 @moida/secrets만 쓴다. 서버 브라우저 · 코드 칸의 일은 서버에서만 돌아 @playwright/mcp · axe-core는 싣지 않는다
const runner = join(root, '../runner');
execFileSync(
  process.execPath,
  [
    join(root, 'node_modules/typescript/bin/tsc'),
    '-p',
    'tsconfig.build.json',
    '--outDir',
    join(dist, 'runner'),
  ],
  { cwd: runner, stdio: 'inherit' },
);
cpSync(join(root, '../../skills'), join(dist, 'skills'), { recursive: true });
// 지난 세션 붙이기의 훅 스크립트 (F1, docs/세션.md 11장): 앱이 켤 때 ~/.moida/bin으로 옮긴다
cpSync(join(root, 'hooks'), join(dist, 'hooks'), { recursive: true });
console.log('core → dist/src/main.js, 러너 → dist/runner/main.js');
