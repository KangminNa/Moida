// 앱에 함께 싣는 Node 실행 파일을 nodejs.org에서 받아 SHASUMS256으로 맞춰 본다 (H1b, docs/허브.md 8h장).
// node scripts/fetch-node.mjs [rust 대상 triple] → tauri/binaries/moida-hub-node-<triple>[.exe] (Tauri externalBin 이름)
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** 앱에 싣는 Node 판. 올릴 때는 여기 한 줄 */
const VERSION = 'v24.24.0';
const PLATFORMS = {
  'x86_64-pc-windows-msvc': ['win-x64', 'zip'],
  'aarch64-pc-windows-msvc': ['win-arm64', 'zip'],
  'x86_64-apple-darwin': ['darwin-x64', 'tar.gz'],
  'aarch64-apple-darwin': ['darwin-arm64', 'tar.gz'],
  'x86_64-unknown-linux-gnu': ['linux-x64', 'tar.gz'],
  'aarch64-unknown-linux-gnu': ['linux-arm64', 'tar.gz'],
};

const triple =
  process.argv[2] ??
  /host: (\S+)/.exec(execFileSync('rustc', ['-vV'], { encoding: 'utf8' }))?.[1] ??
  '';
const pick = PLATFORMS[triple];
if (!pick) throw new Error(`모르는 대상: ${triple}`);
const [platform, ext] = pick;
const win = platform.startsWith('win');
const name = `node-${VERSION}-${platform}`;
const base = `https://nodejs.org/dist/${VERSION}`;

const get = async (url) => {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
};
const sums = (await get(`${base}/SHASUMS256.txt`)).toString('utf8');
const want = sums
  .split('\n')
  .find((l) => l.endsWith(`  ${name}.${ext}`))
  ?.split(' ')[0];
if (!want) throw new Error(`SHASUMS256에 ${name}.${ext}가 없음`);
const archive = await get(`${base}/${name}.${ext}`);
const got = createHash('sha256').update(archive).digest('hex');
if (got !== want) throw new Error(`해시가 다름: ${name}.${ext}`);

const work = mkdtempSync(join(tmpdir(), 'moida-node-'));
try {
  const file = join(work, `${name}.${ext}`);
  writeFileSync(file, archive);
  const inside = win ? `${name}/node.exe` : `${name}/bin/node`;
  // Windows에서는 OS의 bsdtar(zip을 푼다)를 쓴다. Git Bash의 GNU tar는 zip을 못 풀고 "C:"를 원격 호스트로 읽는다
  // (hub-v0.1.0 릴리스에서 실패, 2026-12-18)
  const tar =
    process.platform === 'win32'
      ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
      : 'tar';
  execFileSync(tar, [win ? '-xf' : '-xzf', file, '-C', work, inside], { stdio: 'inherit' });
  const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'tauri', 'binaries');
  mkdirSync(out, { recursive: true });
  const target = join(out, `moida-hub-node-${triple}${win ? '.exe' : ''}`);
  copyFileSync(join(work, inside), target);
  if (!win) chmodSync(target, 0o755);
  console.log(`${name} (sha256 ${got.slice(0, 12)}…) → ${target}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
