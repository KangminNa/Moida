import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { HandError, type VerbContext } from '../hands';
import type { Hand, Mode } from '../permits';

// 파일 · 셸 손의 경로 (H3, docs/허브.md 8f장). 경로는 늘 / 로 쓴 절대 경로(Windows는 C:/…)이고 ~/는 집 폴더.
// 실행 전에 링크를 따라간 실제 경로로 권한을 다시 본다: 권한 준 폴더 안의 링크로 밖에 나가지 못한다.
// 비밀 파일(키 · 인증 정보 · 브라우저 프로필 · 허브 자신의 폴더)은 읽지도 쓰지도 않는다 (원칙 8)

/** 이 이름의 폴더 아래는 모두 비밀 (대소문자 없이) */
const SECRET_DIRS = new Set([
  '.ssh',
  '.aws',
  '.gnupg',
  '.kube',
  '.docker',
  '.moida',
  '.password-store',
  'keychains',
  '1password',
]);

/** 이 경로 조각이 들어 있으면 비밀: 브라우저 프로필 */
const SECRET_PARTS = [
  '/google/chrome/',
  '/google-chrome/',
  '/microsoft/edge/',
  '/mozilla/firefox/',
  '/bravesoftware/',
  '/chromium/',
];

/** 파일 이름이 이러면 비밀 */
const SECRET_FILE =
  /^(\.env(\.(?!example$|sample$|template$)[^/]*)?|\.netrc|\.npmrc|\.pypirc|\.git-credentials|credentials(\.json)?|id_(rsa|dsa|ecdsa|ed25519)|.*\.(pem|key|p12|pfx|jks|keystore|kdbx|ppk))$/i;

export class FilePaths {
  constructor(private readonly home: string = homedir()) {}

  /** 인자의 경로를 다듬는다 (\\ → /, ~/ → 집, 끝 / 없음). 없으면 null. 상대 경로는 그대로 (권한이 덮지 않는다) */
  target(raw: unknown): string | null {
    if (typeof raw !== 'string' || raw.trim() === '') return null;
    let path = raw.trim().replace(/\\/g, '/');
    if (path === '~' || path.startsWith('~/')) path = this.home.replace(/\\/g, '/') + path.slice(1);
    path = path.replace(/\/+/g, '/');
    if (path.length > 1) path = path.replace(/\/$/, '');
    return path;
  }

  static absolute(path: string): boolean {
    return /^(\/|[A-Za-z]:\/)/.test(`${path}/`) && !path.split('/').includes('..');
  }

  /**
   * 실행 전 검사: 절대 경로 · 실제 경로가 권한 안(손 · 모드) · 비밀이 아님. 실제 경로를 돌려준다.
   * 없는 경로(만들 파일)는 있는 데까지 따라간 실제 경로에 나머지를 붙인다
   */
  async check(raw: unknown, ctx: VerbContext, mode: Mode, hand: Hand = 'files'): Promise<string> {
    const path = this.target(raw);
    if (path === null) throw new HandError('not_found', 'path가 없어요');
    if (!FilePaths.absolute(path))
      throw new HandError('out_of_scope', `절대 경로여야 해요 (.. 없이): ${path}`);
    const real = await FilePaths.real(path);
    if (FilePaths.secret(path) || FilePaths.secret(real))
      throw new HandError('secure', `비밀 파일이라 손대지 않아요: ${path}`);
    if (!ctx.allows(real, mode, hand))
      throw new HandError('out_of_scope', `권한 밖이에요 (실제 경로 ${real})`);
    return real;
  }

  /** 링크를 따라간 실제 경로 (/ 로). 없는 끝 부분은 그대로 붙인다 */
  static async real(path: string): Promise<string> {
    const parts = path.split('/');
    for (let cut = parts.length; cut > 0; cut--) {
      const head = parts.slice(0, cut).join('/') || '/';
      const found = await realpath(head).catch(() => null);
      if (found === null) continue;
      const rest = parts.slice(cut).join('/');
      const base = found.replace(/\\/g, '/').replace(/\/$/, '');
      return rest ? `${base}/${rest}` : base || '/';
    }
    return path;
  }

  static secret(path: string): boolean {
    const lower = `${path.toLowerCase()}/`;
    if (SECRET_PARTS.some((p) => lower.includes(p))) return true;
    const segments = path.split('/').filter(Boolean);
    if (segments.some((s) => SECRET_DIRS.has(s.toLowerCase()))) return true;
    const name = segments.at(-1) ?? '';
    return SECRET_FILE.test(name);
  }

  static baseName(path: string): string {
    return path.replace(/\/+$/, '').split('/').at(-1) ?? path;
  }
}
