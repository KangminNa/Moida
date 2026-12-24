// 허브 core를 앱에 실을 꼴로 만든다 (H1b, docs/허브.md 8h장).
// dist/ = 컴파일한 JS + l2-prompt.md · pilot-prompt.md · watch-prompt.md + node_modules/@moida/transcript(세션 찾기 · 보내기, T6). 앱 껍데기가 dist/를 core/로 싣는다
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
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
// 지켜보는 메신저 창을 읽는 지시문 (V5b, docs/허브.md 5z-3장)
cpSync(
  join(root, '../../skills/moida-runner/references/prompts-hub-watch.md'),
  join(dist, 'watch-prompt.md'),
);
// 세션 찾기 · 이어 보내기 (T6): CLI와 같은 패키지. TS 소스 패키지라 JS로 빌드해 main을 dist로 (서버 이미지와 같은 방법)
const transcript = join(root, '../../packages/transcript');
execFileSync(
  process.execPath,
  [
    join(root, 'node_modules/typescript/bin/tsc'),
    '-p',
    'tsconfig.build.json',
    '--outDir',
    join(dist, 'node_modules/@moida/transcript/dist'),
  ],
  { cwd: transcript, stdio: 'inherit' },
);
mkdirSync(join(dist, 'node_modules/@moida/transcript'), { recursive: true });
writeFileSync(
  join(dist, 'node_modules/@moida/transcript/package.json'),
  `${JSON.stringify({ name: '@moida/transcript', private: true, main: 'dist/index.js' }, null, 2)}\n`,
);
// 앱 안의 Moda (M2, docs/허브.md 5h): 러너를 dist/runner로, 러너 스킬을 dist/skills로 싣는다 (ModaRunner.bundled).
// 러너는 node: 모듈만 쓴다. 서버 브라우저 · 코드 칸의 일은 서버에서만 돌아 @playwright/mcp · axe-core는 싣지 않는다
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
