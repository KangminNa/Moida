import type { AppCommands } from '../app-commands';
import type { AppMessage } from '../app-message';

/** 프로젝트 추가 창에서 사람이 누른 것 (앱 → core의 github{do, …}) */
export type GithubPress =
  /** 창을 열었다: 로그인과 목록을 본다 */
  | { readonly do: 'look' | 'login' | 'cancelLogin' }
  /** 받을 위치 고르기 · 이 컴퓨터의 폴더 고르기 (운영체제의 창) */
  | { readonly do: 'home' | 'folder' }
  /** 받기 멈추기 · 끝난 것 걷기 */
  | { readonly do: 'cancel' | 'clear' }
  /** 이 컴퓨터에 있는 저장소의 폴더 열기 */
  | { readonly do: 'open'; readonly folder: string }
  /** as는 바꿔 쓸 폴더 이름 */
  | { readonly do: 'get'; readonly repo: string; readonly as: string | null }
  | { readonly do: 'url'; readonly url: string; readonly as: string | null };

const PLAIN = ['look', 'login', 'cancelLogin', 'home', 'folder', 'cancel', 'clear'] as const;
const NAME_MAX = 140;
const PATH_MAX = 1000;

/** 화면이 보낸 github 한 줄. 모양이 틀리면 버린다 */
export function pressGithub(got: AppMessage, commands: Pick<AppCommands, 'github'>): void {
  const press = read(got);
  if (press) commands.github(press);
}

function read(got: AppMessage): GithubPress | null {
  const what = got.str('do');
  const plain = PLAIN.find((p) => p === what);
  if (plain) return { do: plain };
  const text = (key: string, max: number) => {
    const value = got.str(key)?.trim() ?? '';
    return value && value.length <= max ? value : null;
  };
  const as = text('as', NAME_MAX);
  const [folder, repo, url] = [text('folder', PATH_MAX), text('repo', NAME_MAX), text('url', 500)];
  if (what === 'open' && folder) return { do: 'open', folder };
  if (what === 'get' && repo) return { do: 'get', repo, as };
  if (what === 'url' && url) return { do: 'url', url, as };
  return null;
}
