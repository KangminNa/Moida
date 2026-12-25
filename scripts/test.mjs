// 테스트: 개발 DB와 섞이지 않게 테스트 전용 DB(moida_test)를 매번 새로 만들고, 마이그레이션한 뒤
// 서버·플러그인 테스트(단위 + API)를 돌린다. Docker의 db만 있으면 된다.
// 연결 명령(packages/cli) · 비밀 가리기(packages/secrets) · 세션 파서(packages/transcript) · 허브 core(apps/hub) 테스트는 DB가 필요 없어 이 컴퓨터에서 바로 돌린다. 러너는 단위 테스트와, 전용 DB로 실제 서버와 붙는 통합 테스트까지.
// 브라우저 확장(apps/extension)은 단위 테스트와, Playwright · Chromium이 있으면 확장을 올린 브라우저 시험까지 (없으면 건너뛴다).
//
//   pnpm test                   전부
//   pnpm test -- --test-name-pattern=플러그인   이름으로 골라서
//   pnpm slot 2 test            슬롯 2에서 (작업 트리는 슬롯으로만)
//   pnpm test -- --only=server --shard=1/3     서버 · 플러그인 테스트만, 파일을 셋으로 나눈 첫 몫 (CI가 나란히 돌린다)
//   pnpm test -- --only=rest                   그 나머지 (연결 명령 · 앱 · 웹 · 러너 …)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const root = resolve(dirname(new URL(import.meta.url).pathname), '..');

// 작업 트리에서는 .git이 파일이다. 슬롯 없이 돌리면 본 저장소의 개발 환경과 DB를 함께 쓰게 된다
if (statSync(join(root, '.git')).isFile() && !process.env.MOIDA_SLOT) {
  console.error('작업 트리에서는 pnpm slot <번호> test로 돌려 주세요');
  process.exit(1);
}

// DB 사용자는 옛 이름(cairn)이 기본이다: compose와 같은 값 (이미 만든 DB 볼륨이 그 사용자로 만들어졌다)
const password = process.env.DB_PASSWORD ?? fromEnvFile('DB_PASSWORD') ?? 'cairn';
const user = process.env.MOIDA_DB_USER ?? fromEnvFile('MOIDA_DB_USER') ?? 'cairn';
const testDb = `postgres://${user}:${password}@moida-db:5432/moida_test?sslmode=disable`;
const args = process.argv.slice(2).filter((a) => a !== '--');
const only = option('only');
const shard = option('shard');
if (only !== null && only !== 'server' && only !== 'rest') {
  console.error('--only는 server나 rest예요');
  process.exit(1);
}
const extra = args.filter((a) => !/^--(only|shard)=/.test(a));

const docker = (args) =>
  execFileSync('docker', ['compose', ...args], { cwd: root, stdio: 'inherit' });

// docker가 없는 자리(코드 러너 칸 등)에서는 돌릴 수 없다: 떨어진 것과 가르려고 코드 78로 끝낸다 (러너는 "돌릴 수 없음"으로 적는다)
try {
  execFileSync('docker', ['info'], { stdio: 'ignore' });
} catch {
  console.error(
    'docker가 없거나 꺼져 있어 테스트 DB를 띄울 수 없어요 (pnpm check는 docker 없이 돌아요)',
  );
  process.exit(78);
}

if (only !== 'rest') server();
if (only !== 'server') rest();

function server() {
  docker(['up', '-d', '--wait', 'db']);
  const drop = 'DROP DATABASE IF EXISTS moida_test';
  docker(['exec', '-T', 'db', 'psql', '-q', '-U', user, '-d', 'postgres', '-c', drop]);
  // 코어와 기능 패키지의 마이그레이션 (compose의 migrate가 plugins/*/migrations까지 넘긴다)
  docker(['run', '--rm', '-e', `DATABASE_URL=${testDb}`, 'migrate']);
  const run = ['run', '--rm', '--build', '--no-deps', '-e', `DATABASE_URL=${testDb}`, 'server'];
  const options = [...(shard ? [`--test-shard=${shard}`] : []), ...extra];
  docker([...run, ...pnpm('apps/server', options)]);
}

function rest() {
  // 앱(apps/hub)은 프로토콜 · 권한 · 스크립트 실행 · 연결을 테스트용 손 · 소켓 · claude로.
  // 웹은 화면 밖의 순수한 규칙만 단위 테스트한다 (돌아갈 주소 등, Node의 타입 지우기로 그대로)
  for (const at of [
    'packages/cli',
    'packages/secrets',
    'packages/transcript',
    'apps/hub',
    'apps/web',
    'apps/extension',
    'apps/egress',
    'apps/runner',
  ])
    execFileSync('pnpm', pnpm(at, extra).slice(1), { cwd: root, stdio: 'inherit' });
  execFileSync('pnpm', ['--filter', '@moida/runner', 'test:e2e', ...extra], {
    cwd: root,
    stdio: 'inherit',
  });
}

/** 그 패키지의 test 명령에 옵션을 끼운다: node는 파일 이름 뒤에 온 옵션을 조용히 무시한다 */
function pnpm(at, options) {
  const { name, scripts } = JSON.parse(readFileSync(join(root, at, 'package.json'), 'utf8'));
  const quoted = options.map((o) => ` '${o.replaceAll("'", "'\\''")}'`).join('');
  const line = scripts.test.replace(/^node --test/, `node --test${quoted}`);
  return ['pnpm', '--filter', name, 'exec', 'sh', '-c', line];
}

function option(name) {
  return args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
}

function fromEnvFile(key) {
  const file = join(root, '.env');
  if (!existsSync(file)) return null;
  const line = readFileSync(file, 'utf8')
    .split('\n')
    .find((l) => l.startsWith(`${key}=`));
  return line ? line.slice(key.length + 1).trim() : null;
}
