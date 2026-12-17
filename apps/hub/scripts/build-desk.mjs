// 앱에 함께 싣는 데스크톱 손가락(moida-desk, Rust)을 빌드한다 (H4, docs/허브.md 8j장).
// node scripts/build-desk.mjs [rust 대상 triple] → tauri/binaries/moida-desk-<triple>[.exe] (Tauri externalBin 이름)
// Windows(H4a) · macOS(H4b) 밖에서는 손이 없다고 답하는 빈 손가락이 만들어진다 (externalBin은 모든 OS에 같은 이름이 있어야 한다)
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const triple =
  process.argv[2] ??
  /host: (\S+)/.exec(execFileSync('rustc', ['-vV'], { encoding: 'utf8' }))?.[1] ??
  '';
if (!/^[a-z0-9_]+-[a-z0-9_]+-[a-z0-9_-]+$/.test(triple)) throw new Error(`모르는 대상: ${triple}`);
const manifest = join(root, 'desk', 'Cargo.toml');
execFileSync(
  'cargo',
  ['build', '--release', '--locked', '--manifest-path', manifest, '--target', triple],
  { stdio: 'inherit' },
);
const exe = triple.includes('windows') ? '.exe' : '';
const built = join(root, 'desk', 'target', triple, 'release', `moida-desk${exe}`);
const out = join(root, 'tauri', 'binaries');
mkdirSync(out, { recursive: true });
const target = join(out, `moida-desk-${triple}${exe}`);
copyFileSync(built, target);
if (!exe) chmodSync(target, 0o755);
console.log(`moida-desk → ${target}`);
