import { constants } from 'node:fs';
import { type FileHandle, lstat, open, readdir, readlink, realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import { HandError, type VerbContext } from '../hands';
import type { Hand, Mode } from '../permits';
import { ObeyedPaths } from './obeyed-paths';

// 파일 · 셸 손의 경로 (H3, docs/허브.md 8f장). 경로는 늘 / 로 쓴 절대 경로(Windows는 C:/…)이고 ~/는 집 폴더.
// 실행 전에 링크를 끝까지 따라간 실제 경로로 권한을 다시 본다: 권한 준 폴더 안의 링크로 밖에 나가지 못한다.
// 비밀 파일(키 · 인증 정보 · 브라우저 프로필 · 허브 자신의 폴더)은 읽지도 쓰지도 않는다 (원칙 8).
// git · AI 도구의 설정과 셸 시작 파일(ObeyedPaths)은 파일 손으로 쓰지 않는다: 파일 쓰기 권한이 명령 실행이 되지 않게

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

/** SECRET_FILE과 같은 이름을 글롭으로 (rg · git). rg의 글롭은 파일만 가리지 못해 폴더 이름으로도 흔한 credentials는 뺐다 */
const SECRET_NAMES = [
  ...['.env', '.env.*', '.netrc', '.npmrc', '.pypirc', '.git-credentials', 'credentials.json'],
  ...['id_rsa', 'id_dsa', 'id_ecdsa', 'id_ed25519', '*.pem', '*.key', '*.p12', '*.pfx'],
  ...['*.jks', '*.keystore', '*.kdbx', '*.ppk'],
];

/** 링크를 따라가는 횟수 (운영체제와 같은 40번) */
const LINK_HOPS = 40;

export class FilePaths {
  /** 비밀 파일을 빼는 글롭 (셸의 rg, ShellView) */
  static readonly SECRET_GLOBS: readonly string[] = [
    ...SECRET_DIRS,
    ...SECRET_PARTS.map((part) => `**${part.slice(0, -1)}`),
    ...SECRET_NAMES,
  ].map((glob) => `!${glob}`);

  /** 비밀 파일을 빼는 git의 pathspec (커밋 · 고친 내용의 보기, ShellView) */
  static readonly SECRET_PATHSPECS: readonly string[] = [
    ...[...SECRET_DIRS].map((dir) => `**/${dir}/**`),
    ...SECRET_PARTS.map((part) => `**${part}**`),
    ...[...SECRET_NAMES, 'credentials'].map((name) => `**/${name}`),
  ].map((glob) => `:(top,exclude,icase,glob)${glob}`);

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
    if (hand !== 'files' || mode !== 'write') return real;
    if (await FilePaths.obeyed(path, real))
      throw new HandError('secure', `git · AI 도구의 설정이라 파일 손으로는 쓰지 않아요: ${path}`);
    const home = this.home.replace(/\\/g, '/');
    const own = await FilePaths.real(home);
    if (
      ObeyedPaths.startup(path, home) ||
      ObeyedPaths.startup(real, own) ||
      (await FilePaths.homeLinked(own, real))
    )
      throw new HandError('secure', `저절로 도는 파일이라 파일 손으로는 쓰지 않아요: ${path}`);
    return real;
  }

  /** 폴더를 통째로 옮겨도 되는가. 검사한 실제 경로로 묻는다 (ObeyedPaths.holds) */
  async assertCarry(real: string): Promise<void> {
    const home = await FilePaths.real(this.home.replace(/\\/g, '/'));
    if (ObeyedPaths.holds(real, home))
      throw new HandError('secure', `설정을 담는 폴더라 통째로 옮기지 않아요: ${real}`);
  }

  /**
   * git이나 AI 도구가 그대로 따르는 자리인가 (ObeyedPaths). 이름으로 모르는 둘은 위 폴더를 하나씩 올라가며 본다:
   * 이름이 .git이 아닌 git 폴더(bare 저장소)의 안과, .claude 같은 링크가 가리키는 본체
   */
  private static async obeyed(path: string, real: string): Promise<boolean> {
    if (ObeyedPaths.any(path) || ObeyedPaths.any(real)) return true;
    const parts = real.split('/');
    for (let cut = parts.length; cut > 0; cut--) {
      const dir = parts.slice(0, cut).join('/');
      if (await FilePaths.gitDir(dir, parts[cut])) return true;
      if (await FilePaths.linked(dir, real)) return true;
    }
    return false;
  }

  /** git은 HEAD와 objects · refs(또는 commondir)가 있는 폴더의 config를 따른다. next는 이제 생길 이름 */
  private static async gitDir(dir: string, next = ''): Promise<boolean> {
    const has = async (name: string) =>
      ObeyedPaths.plain(next) === name.toLowerCase() ||
      (await lstat(`${dir}/${name}`).catch(() => null)) !== null;
    if (!(await has('HEAD'))) return false;
    return (await has('commondir')) || ((await has('objects')) && (await has('refs')));
  }

  /** 이 폴더의 .claude 같은 링크가 가리키는 본체의 안(또는 본체를 품은 폴더)인가 */
  private static async linked(dir: string, real: string): Promise<boolean> {
    const names = [...ObeyedPaths.LINKED];
    for (const shelf of ObeyedPaths.SHELVES)
      for (const name of await readdir(`${dir}/${shelf}`).catch(() => []))
        names.push(`${shelf}/${name}`);
    for (const name of names) {
      const at = `${dir}/${name}`;
      const aim = readlink(at).then(() => FilePaths.real(at));
      const body = await aim.catch(() => null);
      if (body !== null && FilePaths.touches(at, body, real, dir)) return true;
    }
    return false;
  }

  /** 집 폴더의 설정 · 시작 파일이 (또는 그 위 폴더가) 링크일 때 그 본체인가. 본체는 집 밖에도 있어 늘 본다 */
  private static async homeLinked(home: string, real: string): Promise<boolean> {
    if (await FilePaths.linked(home, real)) return true;
    for (const name of ObeyedPaths.HOME) {
      const at = `${home}/${name}`;
      const body = await FilePaths.real(at).catch(() => at);
      if (body.toLowerCase() !== at.toLowerCase() && FilePaths.touches(at, body, real, home))
        return true;
    }
    return false;
  }

  /** at이 가리키는 본체를 품었거나, 본체의 안이고 at의 이름으로 읽으면 그대로 따르는 자리 */
  private static touches(at: string, body: string, real: string, home: string): boolean {
    const slash = (p: string) => `${p.toLowerCase()}/`;
    if (slash(body).startsWith(slash(real))) return true;
    if (!slash(real).startsWith(slash(body))) return false;
    const named = at + real.slice(body.length);
    return ObeyedPaths.any(named) || ObeyedPaths.startup(named, home);
  }

  /**
   * 링크를 끝까지 따라간 실제 경로 (/ 로). 없는 끝 부분은 그대로 붙인다.
   * 가리키는 곳이 아직 없는 링크도 그곳으로 본다: 쓰면 거기에 파일이 생긴다. 끝없이 도는 링크는 거절한다
   */
  static async real(path: string, hops = LINK_HOPS): Promise<string> {
    const parts = path.split('/');
    for (let cut = parts.length; cut > 0; cut--) {
      // 맨 앞은 / 나 C:/ (C:만 쓰면 Windows는 그 드라이브의 지금 폴더로 본다)
      const head = cut === 1 ? `${parts[0]}/` : parts.slice(0, cut).join('/');
      const rest = parts.slice(cut).filter((p) => p !== '' && p !== '.');
      const found = await realpath(head).catch(() => null);
      if (found !== null) {
        // 없는 폴더 뒤의 ..은 링크의 글에서만 온다. 글자로만 견주면 밖을 안으로 본다
        if (rest.includes('..')) throw new HandError('out_of_scope', `없는 폴더예요: ${path}`);
        return [found.replace(/\\/g, '/').replace(/\/$/, ''), ...rest].join('/') || '/';
      }
      const link = (await readlink(head).catch(() => null))?.replace(/\\/g, '/');
      if (link === undefined) continue;
      if (hops === 0) throw new HandError('out_of_scope', `끝없이 도는 링크예요: ${path}`);
      const from = /^(\/|[A-Za-z]:\/)/.test(link) ? '' : `${parts.slice(0, cut - 1).join('/')}/`;
      return FilePaths.real([from + link, ...rest].join('/'), hops - 1);
    }
    return path;
  }

  /** 검사한 뒤로 그 폴더가 다른 곳을 가리키게 바뀌지 않았는가 */
  static async same(real: string): Promise<boolean> {
    const folder = real.slice(0, real.lastIndexOf('/')) || '/';
    return (await FilePaths.real(folder)) === folder;
  }

  /**
   * 검사한 그 파일을 쓰려고 연다. 검사와 열기 사이에 파일이나 폴더가 링크로 바뀌었으면 내용을 쓰지 않는다:
   * 끝의 링크는 따라가지 않고(Windows에는 이 옵션이 없다), 연 것이 그 자리의 파일인지 다시 본다
   */
  static async open(real: string, flags: number): Promise<FileHandle> {
    const file = await open(real, flags | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const [mine, there] = await Promise.all([file.stat(), lstat(real)]);
      if (!there.isSymbolicLink() && there.ino === mine.ino && (await FilePaths.same(real)))
        return file;
      throw new HandError('out_of_scope', `그사이 다른 곳을 가리켜요: ${real}`);
    } catch (error) {
      await file.close();
      throw error;
    }
  }

  static secret(path: string): boolean {
    const lower = `${path.toLowerCase()}/`;
    if (SECRET_PARTS.some((p) => lower.includes(p))) return true;
    const segments = path.split('/').filter(Boolean);
    if (segments.some((s) => SECRET_DIRS.has(s.toLowerCase()))) return true;
    const name = segments.at(-1) ?? '';
    return SECRET_FILE.test(name);
  }

  /** 브라우저 프로필의 위 폴더(Google)에 서 있을 때 그 아래의 비밀 폴더 이름(chrome): 글롭은 지금 폴더부터의 경로로만 본다 */
  static secretsBelow(folders: readonly string[]): string[] {
    const names = folders.map((f) => FilePaths.baseName(f.replace(/\\/g, '/')).toLowerCase());
    return SECRET_PARTS.map((part) => part.split('/').filter(Boolean))
      .filter(([up = '', name]) => name !== undefined && names.includes(up))
      .map(([, name = '']) => name);
  }

  static baseName(path: string): string {
    return path.replace(/\/+$/, '').split('/').at(-1) ?? path;
  }
}
