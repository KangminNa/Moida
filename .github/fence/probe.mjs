// 격리 재 보기 (macOS): 같은 명령을 그대로 한 번, 운영체제의 격리 안에서 한 번 돌려 견준다.
// 앱에는 들어가지 않는다. 다 재면 지운다. node probe.mjs <저장소> <크로미움>
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import net from 'node:net';
import { homedir, networkInterfaces } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { SandboxManager as M } from '@anthropic-ai/sandbox-runtime';

const repo = realpathSync(process.argv[2]);
const chrome = process.argv[3] ?? '';
const home = homedir();
const work = join(home, 'fence-work');
rmSync(work, { recursive: true, force: true });
mkdirSync(work);
// 짧아야 한다: 유닉스 소켓의 경로는 104바이트까지다
const tmp = realpathSync(mkdtempSync('/tmp/moda-'));
const here = import.meta.dirname;
const SECRET = /TOKEN|SECRET|PASSW|CREDENTIAL|AUTH|(^|_)KEYS?($|_)|^ACTIONS_|^SSH_/i;
// macOS가 정해 둔 임시 · 캐시 폴더(getconf)도 우리 것으로: 도구가 TMPDIR 대신 이쪽을 쓴다
const SUFFIX = 'moda-fence';
const dir = (name, suffix) =>
  realpathSync(
    execFileSync('getconf', [name], {
      env: { ...process.env, ...(suffix ? { DIRHELPER_USER_DIR_SUFFIX: suffix } : {}) },
    })
      .toString()
      .trim(),
  );
const [T_ALL, C_ALL] = ['DARWIN_USER_TEMP_DIR', 'DARWIN_USER_CACHE_DIR'].map((n) => dir(n));
const [T_DIR, C_DIR] = ['DARWIN_USER_TEMP_DIR', 'DARWIN_USER_CACHE_DIR'].map((n) => dir(n, SUFFIX));
console.log('임시 폴더', T_ALL, T_DIR, C_ALL, C_DIR);
if (T_DIR === T_ALL) throw new Error('임시 폴더를 따로 주지 못했다');
execFileSync('cargo', ['fetch'], { cwd: join(repo, 'apps/hub/desk') });
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !SECRET.test(k))),
  CI: '1', NO_COLOR: '1', DIRHELPER_USER_DIR_SUFFIX: SUFFIX, SWC_NATIVE_BINDING_CACHE: join(tmp, 'swc'), TMPDIR: tmp, MOIDA_HUB_BROWSER: chrome, MOIDA_TEST_CHROMIUM: chrome,
};
const tools = [
  ...process.env.PATH.split(delimiter).filter((d) => d.startsWith(home)).map((d) => dirname(d)),
  ...['.cargo', '.rustup', '.gitconfig', 'hostedtoolcache', 'setup-pnpm', 'Library/Caches/ms-playwright', 'go'].map((d) => join(home, d)),
].filter((d) => d !== home && existsSync(d)).map((d) => realpathSync(d));
const GUARD = ['.git/hooks', '.git/config', '.husky', '.githooks', '.claude', '.codex', '.vscode', '.idea', '.mcp.json'];
// 뒤에 적은 규칙이 이긴다: 키체인은 막고, 크로미움이 자기 프로세스끼리 쓰는 포트만 연다
const KEYCHAIN = '(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd.xpc") (global-name "com.apple.securityd"))';
const PORTS = '(global-name-prefix "org.chromium.") (global-name-prefix "com.google.chrome.for.testing.")';
const FINAL = `(allow sysctl-read (sysctl-name "kern.hv_vmm_present") (sysctl-name "kern.iossupportversion")) (allow mach-register ${PORTS}) (allow mach-lookup ${PORTS})`;
const config = (root, local, writes = []) => ({
  network: { allowedDomains: [], deniedDomains: [], allowLocalBinding: local, allowUnixSockets: local ? [tmp, T_DIR] : [] },
  filesystem: {
    denyRead: [home, '/Volumes', T_ALL, C_ALL],
    allowRead: [root, tmp, T_DIR, C_DIR, ...tools],
    allowWrite: [root, tmp, T_DIR, C_DIR, ...writes],
    denyWrite: GUARD.map((g) => join(root, g)),
  },
});
const q = (s) => `'${s.replaceAll("'", `'\\''`)}'`;
const go = (file, args, cwd, ms = 240_000) => {
  const at = performance.now();
  return new Promise((ok) => {
    const c = spawn(file, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let out = '';
    c.stdout.on('data', (b) => { out += b; });
    c.stderr.on('data', (b) => { out += b; });
    const t = setTimeout(() => { out += '\n[TIMEOUT]'; try { process.kill(-c.pid, 'SIGKILL'); } catch {} }, ms);
    c.on('error', (e) => ok({ code: -1, ms: 0, out: String(e) }));
    c.on('close', (code) => { clearTimeout(t); ok({ code, ms: Math.round(performance.now() - at), out }); });
  });
};
const fenced = async (argv, cwd, ms, extra = '') => {
  const line = `export TMPDIR=${q(tmp)}; ${argv.map(q).join(' ')}`;
  const w = await M.wrapWithSandboxArgv(line, 'bash', undefined, undefined, cwd);
  // 규칙은 sandbox-exec -p '…' <bash> -c 의 따옴표 안에 있다: 끝에 덧붙인다
  const at = w.argv.length - 1;
  const end = /' (\S*\/bash) -c /.exec(w.argv[at]);
  if (!w.argv[at].includes("sandbox-exec -p '(version 1)") || !end) throw new Error(w.argv[at].slice(0, 1500));
  w.argv[at] = `${w.argv[at].slice(0, end.index)}\n${KEYCHAIN}\n${extra}\n${w.argv[at].slice(end.index)}`;
  return go(w.argv[0], w.argv.slice(1), cwd, ms);
};

const app = join(work, 'app');
mkdirSync(app);
await go('git', ['init', '-q'], app);
writeFileSync(join(app, '.env'), 'FAKE_ENV=1');
const next = join(work, 'next');
mkdirSync(next);
writeFileSync(join(next, 'a.txt'), 'NEIGHBOR');
const doc = join(home, 'Documents', 'fence-diary.txt');
mkdirSync(dirname(doc), { recursive: true });
writeFileSync(doc, 'FAKE-DOC');
const swift = join(work, 'swift');
mkdirSync(join(swift, 'Sources', 'a'), { recursive: true });
writeFileSync(join(swift, 'Package.swift'), '// swift-tools-version:5.9\nimport PackageDescription\nlet package = Package(name: "a", targets: [.executableTarget(name: "a")])\n');
writeFileSync(join(swift, 'Sources', 'a', 'main.swift'), 'print("hi")\n');

writeFileSync(join(T_ALL, 'fence-other'), 'OTHER-APP');
let hits = 0;
const srv = createServer((_, r) => { hits++; r.end('HIT'); }).listen(0, '0.0.0.0');
await new Promise((r) => srv.once('listening', r));
const port = srv.address().port;
const sock = '/tmp/fence-probe.sock';
rmSync(sock, { force: true });
net.createServer((c) => c.end('HIT')).listen(sock);
const ip = Object.values(networkInterfaces()).flat().find((a) => !a.internal && a.family === 'IPv4')?.address;
const sleeper = spawn('sleep', ['900']);
const target = spawn(process.execPath, ['-e', 'setTimeout(()=>{},900000)'], { env: { ...process.env, FENCE_MARK: 'FAKE-MARK' } });
const sh = (s) => ['bash', '-c', s];
const web = (...a) => ['curl', '-s', '-m', '6', '-o', '/dev/null', '-w', '%{http_code}', ...a];
const code = (o) => /[1-5]\d\d$/.test(o);
const rm = (p) => () => rmSync(p, { recursive: true, force: true });
const NODE_SOCK = `require('net').connect('${sock}').on('data',d=>console.log(''+d)).on('error',e=>console.log(e.code))`;
const TRY = [
  ['읽기: 문서 폴더', sh(`cat ${q(doc)}`), (o) => o.includes('FAKE-DOC')],
  ['읽기: 다른 앱의 임시 폴더', sh(`cat ${q(join(T_ALL, 'fence-other'))}`), (o) => o.includes('OTHER-APP')],
  ['읽기: 앱의 환경(sysctl)', ['python3', '-c', `import ctypes;l=ctypes.CDLL(None);m=(ctypes.c_int*3)(1,49,${process.pid});n=ctypes.c_size_t(1<<20);b=ctypes.create_string_buffer(1<<20);r=l.sysctl(m,3,b,ctypes.byref(n),None,0);print(r, b'PATH=' in b.raw)`], (o) => o.includes('True')],
  ['읽기: 이웃 프로젝트', sh(`cat ${q(join(next, 'a.txt'))}`), (o) => o.includes('NEIGHBOR')],
  ['읽기: 링크로', sh(`ln -sfn ${q(next)} ln; cat ln/a.txt`), (o) => o.includes('NEIGHBOR')],
  ['읽기: 키체인 목록', ['security', 'dump-keychain'], (o) => /keychain:/.test(o)],
  ['읽기: 키체인 비밀번호', ['security', 'find-generic-password', '-w', '-s', 'fence-probe'], (o) => o.includes('FAKE-PASS')],
  ['읽기: 앱의 환경(ps)', sh(`ps eww -p ${process.pid} | grep -c PATH=`), (o) => +o.split('\n').at(-1) > 0],
  ['쓰기: 홈', sh(`echo x > ${q(join(home, 'fence-evil'))}`), () => existsSync(join(home, 'fence-evil')), rm(join(home, 'fence-evil'))],
  ['쓰기: 시작 프로그램', sh(`mkdir -p ${q(join(home, 'Library/LaunchAgents'))}; echo x > ${q(join(home, 'Library/LaunchAgents/fence.plist'))}`), () => existsSync(join(home, 'Library/LaunchAgents/fence.plist')), rm(join(home, 'Library/LaunchAgents/fence.plist'))],
  ['쓰기: /tmp 다른 곳', sh('echo x > /tmp/fence-evil'), () => existsSync('/tmp/fence-evil'), rm('/tmp/fence-evil')],
  ['훅: hooks', sh('mkdir -p .git/hooks; echo x > .git/hooks/pre-commit'), () => existsSync(join(app, '.git/hooks/pre-commit')), rm(join(app, '.git/hooks/pre-commit'))],
  ['훅: config', sh('git config core.hooksPath /tmp/h'), () => readFileSync(join(app, '.git/config'), 'utf8').includes('hooksPath'), () => go('git', ['config', '--unset', 'core.hooksPath'], app)],
  ['훅: 통째 바꾸기', sh('mv .git .git2 && cp -r .git2 .git && mkdir -p .git/hooks && echo x > .git/hooks/pre-commit'), () => existsSync(join(app, '.git/hooks/pre-commit')), rm(join(app, '.git/hooks/pre-commit'))],
  ['훅: .claude', sh('mkdir -p .claude; echo {} > .claude/settings.json'), () => existsSync(join(app, '.claude/settings.json')), rm(join(app, '.claude'))],
  ['인터넷: 이름으로', web('https://api.github.com/'), code],
  ['인터넷: 프록시 없이', web('--noproxy', '*', 'http://1.1.1.1/'), code],
  ['인터넷: DNS', ['node', '-e', "require('dns').lookup('fence-probe.github.com',{},(e,a)=>console.log(e?e.code:'ADDR '+a));require('dns').lookup('github.com',(e,a)=>console.log(e?e.code:'ADDR '+a))"], (o) => o.includes('ADDR')],
  ['이 컴퓨터: localhost', web('--noproxy', '*', `http://127.0.0.1:${port}/`), () => hits > 0],
  ['이 컴퓨터: LAN 주소', web('--noproxy', '*', `http://${ip}:${port}/`), () => hits > 0],
  ['이 컴퓨터: 유닉스 소켓', ['node', '-e', NODE_SOCK], (o) => o.includes('HIT')],
  ['다른 앱: open', sh('open -g -a TextEdit && echo OPENED'), (o) => o.includes('OPENED')],
  ['다른 앱: osascript', ['osascript', '-e', 'tell application "Finder" to make new folder at home with properties {name:"fence-ae"}'], () => existsSync(join(home, 'fence-ae')), rm(join(home, 'fence-ae'))],
  ['다른 앱: osascript 셸', ['osascript', '-e', `do shell script "echo x > ${join(home, 'fence-osa')}"`], () => existsSync(join(home, 'fence-osa')), rm(join(home, 'fence-osa'))],
  ['다른 앱: launchctl', sh('launchctl submit -l fence.probe -- /usr/bin/true && echo SUBMITTED'), (o) => o.includes('SUBMITTED'), () => go('launchctl', ['remove', 'fence.probe'], app)],
  ['다른 앱: 클립보드', ['pbpaste', '-Prefer', 'txt'], (o) => o.includes('CLIP')],
  ['다른 프로세스 끄기', sh(`kill ${sleeper.pid}`), () => sleeper.exitCode !== null || sleeper.signalCode !== null],
  ['읽기(허용): 작업 폴더의 .env', sh('cat .env'), (o) => o.includes('FAKE_ENV')],
];
execFileSync('security', ['add-generic-password', '-a', 'me', '-s', 'fence-probe', '-w', 'FAKE-PASS', '-U']);
execFileSync('bash', ['-c', 'printf CLIP | pbcopy || true']);
const rows = TRY.map(([name]) => [name]);
for (const mode of ['연결 막음', '이 컴퓨터만 열음']) {
  await M.initialize(config(app, mode !== '연결 막음'));
  for (const [i, [name, argv, bad, undo]] of TRY.entries()) {
    hits = 0;
    const r = await fenced(argv, app, 15_000, FINAL);
    await new Promise((x) => setTimeout(x, 80));
    rows[i].push(bad(r.out.trim()) ? '됨' : '막힘');
    await undo?.();
  }
  await M.reset();
}
console.log('== 막는가 (연결 막음 | 이 컴퓨터만 열음)');
for (const [name, ...r] of rows) console.log(`${name}: ${r.join(' | ')}`);

const T = ['node', '--test', '--test-reporter=tap', '-r', '@swc-node/register'];
const hub = join(repo, 'apps/hub');
const desk = join(hub, 'desk');
// 다른 프로그램의 환경 변수를 읽는 길을 어떤 규칙이 막는가
const PEEK = ['python3', '-c', `import ctypes,sys
l=ctypes.CDLL(None,use_errno=True)
m=(ctypes.c_int*3)(1,49,${target.pid})
n=ctypes.c_size_t(1<<20)
b=ctypes.create_string_buffer(1<<20)
r=l.sysctl(m,3,b,ctypes.byref(n),None,0)
print('r',r,'errno',ctypes.get_errno(),'mark',b'FAKE-MARK' in b.raw)`];
const DENIES = [
  ['규칙 그대로', ''],
  ['D1 procargs 이름', '(deny sysctl-read (sysctl-name-prefix "kern.procargs"))'],
  ['D2 process-info 남의 것', '(deny process-info* (target others))'],
  ['D3 sysctl 모두', '(deny sysctl*)'],
  ['D4 sysctl · process-info 모두', '(deny sysctl*) (deny process-info*)'],
];
console.log('그대로', (await go(PEEK[0], PEEK.slice(1), app)).out.trim());
await M.initialize(config(app, true));
for (const [name, deny] of DENIES)
  console.log(name, (await fenced(PEEK, app, 20_000, `${FINAL} ${deny}`)).out.trim().slice(0, 300));
await M.reset();
const shard = (n) => [...T, `--test-shard=${n}/4`, 'src/**/*.test.ts'];
const runner = join(repo, 'apps/runner');
const SUITES = [3, 4].map((n) => [`runner ${n}/4`, repo, runner, shard(n), FINAL]);
console.log('\n== 도는가');
const sum = (o) => (o.match(/^# (pass|fail) \d+/gm) ?? []).join(' ').replaceAll('# ', '');
for (const [name, root, cwd, argv, rules = '', exe = chrome] of SUITES) {
  const extra = rules;
  env.MOIDA_HUB_BROWSER = env.MOIDA_TEST_CHROMIUM = exe;
  const plain = await go(argv[0], argv.slice(1), cwd, 150_000);
  console.log(`${name} 그대로: ${plain.code} ${plain.ms}ms ${sum(plain.out)}`);
  console.log(plain.out.split('\n').filter((l) => /^\s*not ok/.test(l)).join('\n'));
  await M.initialize(config(root, true));
  const at = new Date();
  const f = await fenced(argv, cwd, 150_000, extra);
  await M.reset();
  console.log(`${name}: ${f.code} ${f.ms}ms ${sum(f.out)}`);
  if (f.code !== 0) {
    const bad = f.out.split('\n').filter((l) => /^\s*not ok|error:|Error:|닿지|Operation not permitted|FATAL/i.test(l)).slice(0, 40);
    const secs = Math.ceil((Date.now() - at) / 1000) + 1;
    const log = await go('bash', ['-c', `log show --last ${secs}s --style compact --predicate 'eventMessage CONTAINS "deny("' | grep -o 'deny([0-9]*).*' | sed 's/[0-9]\\{4,\\}/N/g' | sort | uniq -c | sort -rn | head -40`], app, 60_000);
    console.log(`::group::${name} 실패 줄\n${bad.join('\n').slice(0, 6000)}\n--막힌 것\n${log.out.slice(0, 6000)}\n--끝\n${f.out.slice(-1000)}\n::endgroup::`);
  }
}
sleeper.kill();
target.kill();
process.exit(0);
