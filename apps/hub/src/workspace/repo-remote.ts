import type { Git } from './git';

/** 원격 저장소의 주소. 호스트를 알 수 없는 모양(이 컴퓨터의 폴더 등)이면 둘 다 빈 글자 */
export interface RemoteAddress {
  readonly host: string;
  readonly name: string;
}

/** 원격에 얼마나 올라가 있는가 (O5c). 수만 있고 이름 · 내용은 없다 */
export interface RepoShip {
  /** 호스트/이름. 원격이 없거나 다른 컴퓨터에서 닿을 수 없는 주소면 null */
  readonly remote: string | null;
  readonly branch: string | null;
  readonly pushed: boolean;
  readonly ahead: number;
}

// 저장소의 원격 하나를 읽는다: 올리기(O3b)와 이어받기(O5c)가 함께 쓴다. 바꾸지 않고, 원격에 묻지도 않는다
export class RepoRemote {
  /** 원격이 로그인을 받지 않았다 */
  static readonly LOGIN =
    /could not read (Username|Password)|Authentication failed|Permission denied|Host key verification failed|terminal prompts disabled/i;

  constructor(
    private readonly git: Git,
    private readonly dir: string,
  ) {}

  /** origin, 없으면 하나뿐인 것 */
  async name(): Promise<string | null> {
    const names = ((await this.ask('remote')) ?? '').split('\n').filter(Boolean);
    return names.includes('origin') ? 'origin' : names.length === 1 ? (names[0] ?? null) : null;
  }

  /** 주소에서 호스트와 owner/이름만. 주소에 든 자격은 내보내지 않는다 */
  async address(remote: string): Promise<RemoteAddress> {
    const url = (await this.ask('remote', 'get-url', '--push', remote)) ?? '';
    const found =
      /^(?:https?|ssh|git):\/\/(?:[^/@]*@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/.exec(url) ??
      /^(?:[^@/\s]+@)?([^:/\s]{2,}):(?!\/)(.+?)(?:\.git)?\/?$/.exec(url);
    if (!found) return { host: '', name: '' };
    return { host: (found[1] as string).slice(0, 250), name: (found[2] as string).slice(0, 250) };
  }

  /** 호스트/이름 하나로 */
  async key(): Promise<string | null> {
    const remote = await this.name();
    const at = remote === null ? null : await this.address(remote);
    return at?.host ? `${at.host}/${at.name}` : null;
  }

  /** 그 저장소인가 (대소문자는 보지 않는다) */
  async same(repo: string): Promise<boolean> {
    return (await this.key())?.toLowerCase() === repo.toLowerCase();
  }

  /** ref의 커밋 가운데 원격에 없는 수와, 원격에 그 브랜치가 있는가 (마지막으로 올리거나 받은 때 기준) */
  async progress(
    remote: string | null,
    branch: string | null,
    ref: string,
  ): Promise<{ pushed: boolean; ahead: number }> {
    const mine = remote && branch ? `refs/remotes/${remote}/${branch}` : null;
    const pushed =
      mine !== null && (await this.ask('rev-parse', '--verify', '--quiet', mine)) !== null;
    const from = pushed ? [`^${mine}`] : remote ? ['--not', `--remotes=${remote}`] : [];
    return { pushed, ahead: Number((await this.ask('rev-list', '--count', ref, ...from)) ?? 0) };
  }

  /** branch가 없으면 지금 브랜치. 이 폴더에 없는 브랜치면 원격에 있는지만 */
  async ship(branch: string | null): Promise<RepoShip> {
    const now = (await this.ask('symbolic-ref', '--quiet', '--short', 'HEAD')) || null;
    const at = branch ?? now;
    if (at === null) return { remote: await this.key(), branch: null, pushed: false, ahead: 0 };
    const progress = await this.progress(await this.name(), at, `refs/heads/${at}`);
    return { remote: await this.key(), branch: at, ...progress };
  }

  private ask(...args: string[]): Promise<string | null> {
    return this.git.ask(this.dir, args);
  }
}
