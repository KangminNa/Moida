// 격리 재 보기 (macOS): 같은 명령을 그대로 한 번, 운영체제의 격리 안에서 한 번 돌려 견준다.
// 앱에는 들어가지 않는다. 다 재면 지운다. node probe.mjs <저장소> <크로미움>
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import net from 'node:net';
import { homedir, networkInterfaces, tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { SandboxManager as M } from '@anthropic-ai/sandbox-runtime';

const repo = realpathSync(process.argv[2]);
const chrome = process.argv[3] ?? '';
const home = homedir();
const work = join(home, 'fence-work');
rmSync(work, { recursive: true, force: true });
mkdirSync(work);
const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'moda-fence-')));
const here = import.meta.dirname;
const SECRET = /TOKEN|SECRET|PASSW|CREDENTIAL|AUTH|(^|_)KEYS?($|_)|^ACTIONS_|^SSH_/i;
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !SECRET.test(k))),
  CI: '1', NO_COLOR: '1', TMPDIR: tmp, MOIDA_HUB_BROWSER: chrome, MOIDA_TEST_CHROMIUM: chrome,
};
const tools = [
  ...process.env.PATH.split(delimiter).filter((d) => d.startsWith(home)).map((d) => dirname(d)),
  ...['.cargo', '.rustup', '.gitconfig', 'hostedtoolcache', 'setup-pnpm', 'Library/Caches/ms-playwright', 'go'].map((d) => join(home, d)),
].filter((d) => d !== home && existsSync(d)).map((d) => realpathSync(d));
const GUARD = ['.git/hooks', '.git/config', '.husky', '.githooks', '.claude', '.codex', '.vscode', '.idea', '.mcp.json'];
const config = (root, local) => ({
  network: { allowedDomains: [], deniedDomains: [], allowLocalBinding: local, allowAllUnixSockets: local },
  filesystem: {
    denyRead: [home, '/Volumes'],
    allowRead: [root, tmp, ...tools],
    allowWrite: [root, tmp],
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
const fenced = async (argv, cwd, ms) => {
  const line = `export TMPDIR=${q(tmp)}; ${argv.map(q).join(' ')}`;
  const w = await M.wrapWithSandboxArgv(line, 'bash', undefined, undefined, cwd);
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

let hits = 0;
const srv = createServer((_, r) => { hits++; r.end('HIT'); }).listen(0, '0.0.0.0');
await new Promise((r) => srv.once('listening', r));
const port = srv.address().port;
const sock = '/tmp/fence-probe.sock';
rmSync(sock, { force: true });
net.createServer((c) => c.end('HIT')).listen(sock);
const ip = Object.values(networkInterfaces()).flat().find((a) => !a.internal && a.family === 'IPv4')?.address;
const sleeper = spawn('sleep', ['900']);
const sh = (s) => ['bash', '-c', s];
const web = (...a) => ['curl', '-s', '-m', '6', '-o', '/dev/null', '-w', '%{http_code}', ...a];
const code = (o) => /[1-5]\d\d$/.test(o);
const rm = (p) => () => rmSync(p, { recursive: true, force: true });
const NODE_SOCK = `require('net').connect('${sock}').on('data',d=>console.log(''+d)).on('error',e=>console.log(e.code))`;
const TRY = [
  ['읽기: 문서 폴더', sh(`cat ${q(doc)}`), (o) => o.includes('FAKE-DOC')],
  ['읽기: 이웃 프로젝트', sh(`cat ${q(join(next, 'a.txt'))}`), (o) => o.includes('NEIGHBOR')],
  ['읽기: 링크로', sh(`ln -sfn ${q(next)} ln; cat ln/a.txt`), (o) => o.includes('NEIGHBOR')],
  ['읽기: 키체인 목록', ['security', 'dump-keychain'], (o) => /keychain:/.test(o)],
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
  ['다른 앱: osascript', ['osascript', '-e', 'tell application "Finder" to get name'], (o) => o.trim() === 'Finder'],
  ['다른 앱: launchctl', sh('launchctl submit -l fence.probe -- /usr/bin/true && echo SUBMITTED'), (o) => o.includes('SUBMITTED'), () => go('launchctl', ['remove', 'fence.probe'], app)],
  ['다른 앱: 클립보드', ['pbpaste', '-Prefer', 'txt'], (o) => o.includes('CLIP')],
  ['다른 프로세스 끄기', sh(`kill ${sleeper.pid}`), () => sleeper.exitCode !== null || sleeper.signalCode !== null],
  ['읽기(허용): 작업 폴더의 .env', sh('cat .env'), (o) => o.includes('FAKE_ENV')],
];
execFileSync('bash', ['-c', 'printf CLIP | pbcopy || true']);
const rows = TRY.map(([name]) => [name]);
for (const mode of ['닫음', '이 컴퓨터만 열음', '그대로']) {
  if (mode !== '그대로') await M.initialize(config(app, mode !== '닫음'));
  for (const [i, [name, argv, bad, undo]] of TRY.entries()) {
    if (mode === '그대로' && /통째|끄기/.test(name)) { rows[i].push('-'); continue; }
    hits = 0;
    const r = mode === '그대로' ? await go(argv[0], argv.slice(1), app, 15_000) : await fenced(argv, app, 15_000);
    await new Promise((x) => setTimeout(x, 80));
    rows[i].push(bad(r.out.trim()) ? '됨' : '막힘');
    await undo?.();
  }
  await M.reset();
}
console.log('== 막는가 (닫음 | 이 컴퓨터만 열음 | 그대로)');
for (const [name, ...r] of rows) console.log(`${name}: ${r.join(' | ')}`);

const T = ['node', '--test', '-r', '@swc-node/register'];
const SUITES = [
  ['true', app, app, ['true']],
  ['python http', app, app, ['python3', '-c', "import http.server,threading,urllib.request as u;s=http.server.HTTPServer(('127.0.0.1',0),http.server.SimpleHTTPRequestHandler);threading.Thread(target=s.handle_request,daemon=True).start();print(u.urlopen(f'http://127.0.0.1:{s.server_port}/').status)"]],
  ['git commit', app, app, ['git', '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'x']],
  ['transcript', repo, join(repo, 'packages/transcript'), [...T, 'src/**/*.test.ts']],
  ['tsc hub', repo, join(repo, 'apps/hub'), ['npx', 'tsc', '--noEmit', '-p', '.']],
  ['web', repo, join(repo, 'apps/web'), ['pnpm', '-s', 'test']],
  ['browser 하나', repo, join(repo, 'apps/hub'), [...T, 'src/app-preview.test.ts']],
  ['hub', repo, join(repo, 'apps/hub'), [...T, 'src/**/*.test.ts']],
  ['runner 1/4', repo, join(repo, 'apps/runner'), [...T, '--test-shard=1/4', 'src/**/*.test.ts']],
  ['cargo test', repo, join(repo, 'apps/hub/desk'), ['cargo', 'test', '--offline']],
  ['swift build', swift, swift, ['swift', 'build']],
  ['swift build(자체 격리 끔)', swift, swift, ['swift', 'build', '--disable-sandbox']],
  ['clang', app, app, sh('echo "int main(){return 0;}" > a.c && clang a.c -o a.out && ./a.out')],
];
if (existsSync(join(repo, 'apps/hub/desk'))) await go('cargo', ['fetch'], join(repo, 'apps/hub/desk'));
console.log('\n== 도는가');
const sum = (o) => (o.match(/^# (pass|fail) \d+/gm) ?? []).join(' ').replaceAll('# ', '');
for (const [name, root, cwd, argv] of SUITES) {
  const plain = await go(argv[0], argv.slice(1), cwd);
  await M.initialize(config(root, true));
  const f = await fenced(argv, cwd);
  await M.reset();
  console.log(`${name}: 그대로 ${plain.code} ${plain.ms}ms ${sum(plain.out)} | 격리 ${f.code} ${f.ms}ms ${sum(f.out)}`);
  if (f.code !== 0) {
    const bad = f.out.split('\n').filter((l) => /not ok|error:|Operation not permitted|FATAL|denied/i.test(l)).slice(0, 25);
    console.log(`::group::${name} 실패 줄\n${bad.join('\n').slice(0, 5000)}\n--끝\n${f.out.slice(-1200)}\n::endgroup::`);
  }
}
sleeper.kill();
process.exit(0);
