/** 받을 저장소 하나 */
export interface RepoSource {
  /** git에 주는 주소 */
  readonly url: string;
  /** 화면에 보이는 이름 (owner/이름, GitHub가 아니면 호스트/경로) */
  readonly name: string;
  /** 받을 폴더의 이름 */
  readonly folder: string;
  /** GitHub의 저장소면 owner/이름 */
  readonly github: string | null;
}

const PART = '[A-Za-z0-9._-]+';
const FULL = new RegExp(`^(${PART})/(${PART})$`);
/** 폴더 이름으로 쓸 수 있는가: 숨김 폴더 · 옵션으로 읽히는 이름 · Windows가 못 쓰는 이름은 뺀다 */
const FOLDER = /^[\p{L}\p{N}_][\p{L}\p{N}._ -]{0,99}$/u;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

export const folderOk = (name: string): boolean =>
  FOLDER.test(name) && !/[. ]$/.test(name) && !RESERVED.test(name);

export function githubRepo(fullName: string): RepoSource | null {
  const found = FULL.exec(fullName.replace(/\.git$/, ''));
  const name = found?.[2] ?? '';
  if (!found || !folderOk(name.replace(/^[.-]+/, '')) || /^\.{1,2}$/.test(found[1] ?? ''))
    return null;
  const github = `${found[1]}/${name}`;
  const url = `https://github.com/${github}.git`;
  return { url, name: github, folder: name.replace(/^[.-]+/, ''), github };
}

/**
 * 사람이 붙여 넣은 주소. https와 ssh만 받는다 (git의 다른 통로는 명령을 돌릴 수 있다).
 * 비밀번호나 토큰이 든 주소는 받은 폴더의 설정에 그대로 남아 AI도 읽으므로 받지 않는다
 */
export function readAddress(text: string): RepoSource | { readonly error: string } {
  const bad = { error: '저장소의 주소를 넣어 주세요. https:// 나 git@ 으로 시작해요' };
  const at = text.trim();
  const short = githubRepo(at);
  if (short) return short;
  const scp = /^(?:([A-Za-z0-9._-]+)@)([A-Za-z0-9.-]{2,250}):(?!\/)([^\s:?#]+)$/.exec(at);
  if (scp) return source(`${scp[1]}@${scp[2]}:${scp[3]}`, scp[2] ?? '', scp[3] ?? '');
  let url: URL;
  try {
    url = new URL(at);
  } catch {
    return bad;
  }
  if (url.password) return { error: '주소에 비밀번호나 토큰을 넣지 마세요. 뺀 주소를 넣어 주세요' };
  if (url.protocol === 'http:') return { error: 'https:// 로 시작하는 주소만 받을 수 있어요' };
  if (!url.hostname || /\s|%00/.test(url.pathname)) return bad;
  const path = url.pathname.replace(/^\/+|\/+$/g, '');
  if (url.protocol === 'ssh:') {
    const host = `${url.username ? `${url.username}@` : ''}${url.host}`;
    return source(`ssh://${host}/${path}`, url.hostname, path);
  }
  if (url.protocol !== 'https:') return bad;
  // 브라우저 주소 줄에서 복사한 GitHub 주소: 파일 · 브랜치 화면이어도 저장소만
  if (/^(www\.)?github\.com$/.test(url.hostname))
    return githubRepo(path.split('/').slice(0, 2).join('/')) ?? bad;
  // 이름 자리에 토큰을 넣은 주소가 있어 뺀다
  return source(`https://${url.host}/${path}`, url.hostname, path);
}

function source(url: string, host: string, path: string): RepoSource | { readonly error: string } {
  const name = path.replace(/\/+$/, '').replace(/\.git$/, '');
  const folder = decode(name.split('/').at(-1) ?? '').replace(/^[.-]+/, '');
  if (host.startsWith('-') || !folderOk(folder))
    return { error: '저장소의 이름을 알 수 없는 주소예요' };
  const github = host === 'github.com' && FULL.test(name) ? name : null;
  return { url, name: github ?? `${host}/${name}`, folder, github };
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return '';
  }
}
