// 허브 core를 앱에 실을 꼴로 만든다 (H1b, docs/허브.md 8h장).
// dist/ = 컴파일한 JS + l2-prompt.md + node_modules/playwright-core(링크를 풀어 복사). 앱 껍데기가 dist/를 core/로 싣는다
import { execFileSync } from 'node:child_process';
import { cpSync, realpathSync, rmSync } from 'node:fs';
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
const pw = realpathSync(join(root, 'node_modules/playwright-core'));
cpSync(pw, join(dist, 'node_modules/playwright-core'), { recursive: true, dereference: true });
console.log('core → dist/src/main.js');
