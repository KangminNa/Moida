import type { HubStatus } from '../hub-status';
import type { FolderGrant } from '../setup/folder-grant';
import type { pickFolder } from '../setup/folder-pick';
import type { HubRest } from '../ship/app-pulls';
import { registerRepo } from './app-repos';
import type { CodeHome } from './code-home';
import { type GhCli, GhError } from './gh-cli';
import { GhLogin } from './gh-login';
import type { GithubPress } from './github-press';
import { folderOk, githubRepo, type RepoSource, readAddress } from './repo-address';
import type { RepoClone } from './repo-clone';
import { listRepos, type RepoRow } from './repo-list';
import type { ReposHere } from './repos-here';
import type { WebAddAsk, WebConsent } from './web-consent';

/** 받기 하나의 지금. done · failed에서 멈춰 있고 화면이 닫으면(clear) 지운다 */
export interface GetView {
  readonly name: string;
  /** 받는 폴더 (화면용, 집 폴더는 ~) */
  readonly to: string;
  /** 이미 있는 폴더를 여는 것이라 받지 않는다 */
  readonly own: boolean;
  /** ask는 웹에서 고른 것을 이 컴퓨터에서 허용하기를 기다림 */
  readonly step: 'ask' | 'check' | 'receive' | 'allow' | 'register' | 'done' | 'failed';
  readonly percent: number;
  readonly error: string | null;
  /** 같은 이름의 폴더가 있을 때 대신 쓸 이름 */
  readonly free: string | null;
  /** 허용한 폴더 (새 작업에 고른다) */
  readonly folder: string | null;
  /** 서버에 등록한 프로젝트 */
  readonly projectId: string | null;
  /** 다 됐지만 알릴 것 */
  readonly note: string | null;
}

/** core → 앱 github. 로그인한 토큰은 어디에도 싣지 않는다 */
export interface GithubView {
  readonly account: {
    readonly state: 'checking' | 'out' | 'installing' | 'waiting' | 'in';
    readonly code: string | null;
    readonly error: string | null;
  };
  /** here는 이 컴퓨터에 이미 있는 폴더 */
  readonly repos: readonly (RepoRow & { readonly here: string | null })[];
  readonly loading: boolean;
  /** 300개보다 많아 다 보이지 않는다 */
  readonly more: boolean;
  readonly error: string | null;
  /** 받는 폴더 (화면용) */
  readonly home: string;
  readonly get: GetView | null;
}

export interface AddNeeds {
  readonly gh: GhCli;
  readonly login?: GhLogin;
  readonly clone: Pick<RepoClone, 'run'>;
  readonly here: Pick<ReposHere, 'find'>;
  readonly home: CodeHome;
  readonly grant: Pick<FolderGrant, 'folder'>;
  readonly status: () => HubStatus | null;
  readonly server: HubRest;
  readonly consent: Pick<WebConsent, 'ask' | 'answer' | 'reset'>;
  readonly pick: typeof pickFolder;
  readonly show: (view: GithubView) => void;
}

// 프로젝트 추가 (2026-12-30, docs/허브.md 5d-7장): GitHub에서 고르거나 주소로 받거나 이 컴퓨터의 폴더를 연다.
// 받은 폴더는 파일 · 명령 실행을 함께 허용하고, GitHub의 저장소면 서버의 프로젝트로도 등록한다. 한 번에 하나씩 받는다
export class AddProject {
  private account: GithubView['account'] = { state: 'checking', code: null, error: null };
  private rows: readonly RepoRow[] = [];
  private places = new Map<string, string>();
  private loading = false;
  private more = false;
  private error: string | null = null;
  private get: GetView | null = null;
  private signing: AbortController | null = null;
  private getting: AbortController | null = null;
  private readonly login: GhLogin;

  constructor(private readonly needs: AddNeeds) {
    this.login = needs.login ?? new GhLogin(needs.gh);
  }

  view(): GithubView {
    const { account, loading, more, error, get } = this;
    const repos = this.rows.map((r) => ({
      ...r,
      here: this.places.get(AddProject.key(r.name)) ?? null,
    }));
    return { account, repos, loading, more, error, get, home: this.needs.home.short() };
  }

  /** web이면 웹에서 누른 것이라 받기 전에 이 컴퓨터의 허용을 본다 */
  async press(p: GithubPress, web = false): Promise<void> {
    switch (p.do) {
      case 'look':
        return this.look();
      case 'login':
        return this.signIn();
      case 'cancelLogin':
        return this.signing?.abort();
      case 'cancel':
        return this.getting?.abort();
      case 'clear':
        return this.clear();
      case 'answer':
        return this.needs.consent.answer(p.ok);
      case 'askAgain':
        return this.needs.consent.reset();
      case 'home':
        return this.move();
      case 'folder':
        return this.open(await this.needs.pick());
      case 'open':
        // 화면이 말한 경로를 믿지 않는다: 앱이 찾아 둔 폴더만
        return this.open([...this.places.values()].find((dir) => dir === p.folder) ?? null, web);
      case 'get': {
        const from = githubRepo(p.repo);
        return from
          ? this.receive(from, p.as ?? from.folder, web)
          : this.fail(p.repo, '받을 수 없는 저장소예요');
      }
      case 'url': {
        const from = readAddress(p.url);
        return 'error' in from
          ? this.fail('', from.error)
          : this.receive(from, p.as ?? from.folder, web);
      }
    }
  }

  /** 앱을 끄거나 로그아웃한다 */
  stop(): void {
    this.signing?.abort();
    this.getting?.abort();
  }

  private async look(): Promise<void> {
    if (this.signing || this.loading) return this.show();
    if (!this.needs.gh.ready) return this.signed('out');
    this.loading = true;
    this.error = null;
    this.show();
    const seen: RepoRow[] = [];
    try {
      const looking = this.needs.here.find(this.roots());
      this.more = await listRepos(this.needs.gh, (rows) => {
        seen.push(...rows);
        this.rows = [...seen];
        this.signed('in');
      });
      this.places = await looking;
    } catch (error) {
      const known = error instanceof GhError ? error : null;
      // 이미 본 목록이 있으면 그대로 두고 까닭만 알린다
      if (known?.login) {
        this.rows = [];
        this.account = { state: 'out', code: null, error: null };
      } else {
        this.account = { state: 'in', code: null, error: null };
        this.error = known?.message ?? 'GitHub의 목록을 읽지 못했어요';
      }
    }
    this.loading = false;
    this.show();
  }

  private async signIn(): Promise<void> {
    if (this.signing) return;
    const stop = new AbortController();
    this.signing = stop;
    let error: string | null = null;
    if (!this.needs.gh.ready) {
      this.signed('installing');
      error = await this.needs.gh.install(stop.signal);
    }
    if (!error && !stop.signal.aborted) {
      this.signed('waiting');
      error = await this.login.run((code) => this.signed('waiting', code), stop.signal);
    }
    this.signing = null;
    if (error || stop.signal.aborted) return this.signed('out', null, error);
    this.account = { state: 'checking', code: null, error: null };
    return this.look();
  }

  private async move(): Promise<void> {
    const path = await this.needs.pick('code');
    if (path !== null) this.needs.home.set(path);
    this.show();
  }

  private async receive(from: RepoSource, folder: string, web: boolean): Promise<void> {
    if (this.getting) return;
    const { home } = this.needs;
    const to = home.short(`${home.dir.replace(/[\\/]+$/, '')}/${folder}`);
    if (!folderOk(folder)) return this.fail(from.name, '폴더 이름으로 쓸 수 없어요');
    if (!this.needs.status()?.connected)
      return this.fail(from.name, '서버에 연결된 뒤에 다시 해 주세요');
    const stop = new AbortController();
    this.getting = stop;
    this.get = { ...AddProject.blank(from.name), to };
    this.show();
    try {
      if (web && !(await this.agreed({ kind: 'get', name: from.name, to }, stop.signal))) return;
      const made = await home.make(folder);
      if (made === null)
        return this.fail(from.name, '같은 이름의 폴더가 이미 있어요', home.free(folder), to);
      const failed = await this.needs.clone.run(
        from,
        made,
        (percent) => this.at('receive', percent),
        stop.signal,
      );
      if (stop.signal.aborted) return this.clear(true);
      if (failed) return this.fail(from.name, failed, null, to);
      await this.settle(made, from.github);
    } catch (error) {
      console.error(`[github] 받기 실패: ${(error as Error).message.slice(0, 300)}`);
      this.fail(
        from.name,
        `${home.short()} 폴더에 쓰지 못했어요. 받을 위치를 바꿔 주세요`,
        null,
        to,
      );
    } finally {
      this.getting = null;
    }
  }

  /** 이 컴퓨터에 이미 있는 폴더 */
  private async open(dir: string | null, web = false): Promise<void> {
    if (dir === null || this.getting) return;
    const stop = new AbortController();
    this.getting = stop;
    const path = dir.length > 1 ? dir.replace(/[\\/]+$/, '') : dir;
    const name = path.split(/[\\/]/).at(-1) || path;
    const to = this.needs.home.short(path);
    this.get = { ...AddProject.blank(name), own: true, to };
    try {
      const asks = web && !this.allowed(path);
      if (asks && !(await this.agreed({ kind: 'open', name, to: path }, stop.signal))) return;
      const [key = null] = (await this.needs.here.find([path])).entries().next().value ?? [];
      const own = key?.startsWith('github.com/') ? key.slice('github.com/'.length) : null;
      await this.settle(path, own);
    } finally {
      this.getting = null;
    }
  }

  /** 웹에서 고른 것을 이 컴퓨터의 사람이 허용했는가. 아니면 까닭을 남긴다 */
  private async agreed(q: WebAddAsk, signal: AbortSignal): Promise<boolean> {
    this.at('ask', 0);
    const said = await this.needs.consent.ask(q, signal);
    if (said === 'yes') {
      this.at('check', 0);
      return true;
    }
    if (said === 'stopped') this.clear(true);
    else {
      const why =
        said === 'no' ? '이 컴퓨터에서 거절했어요' : '이 컴퓨터에서 허용하지 않아 멈췄어요';
      this.fail(q.name, why, null, this.get?.to);
    }
    return false;
  }

  /** 파일과 명령을 이미 허용한 폴더인가 */
  private allowed(path: string): boolean {
    const grants = this.needs.status()?.grants ?? [];
    return ['files', 'shell'].every((hand) =>
      grants.some((g) => g.hand === hand && g.target === path && g.mode === 'write' && !g.localOff),
    );
  }

  /** 받은(또는 고른) 폴더를 허용하고 등록한다. 여기서부터는 폴더를 지우지 않는다 */
  private async settle(dir: string, github: string | null): Promise<void> {
    this.at('allow', 100);
    const { folder, shell } = await this.needs.grant.folder(dir);
    const name = this.get?.name ?? '';
    if (folder === null)
      return this.fail(name, '이 폴더를 허용하지 못했어요. 웹에서 해 주세요', null, this.get?.to);
    let note = shell ? null : '파일만 허용했어요. 명령 실행은 웹에서 해 주세요';
    let projectId: string | null = null;
    if (github) {
      this.at('register', 100);
      const got = await registerRepo(this.needs.server, github);
      note = got.note ?? note;
      projectId = got.projectId;
      this.places.set(AddProject.key(github), dir);
    }
    if (!this.get) return;
    this.get = { ...this.get, step: 'done', folder, projectId, note };
    this.show();
  }

  private at(step: GetView['step'], percent: number): void {
    if (!this.get) return;
    this.get = { ...this.get, step, percent };
    this.show();
  }

  private fail(name: string, error: string, free: string | null = null, to = ''): void {
    this.get = { ...AddProject.blank(name.slice(0, 200)), to, step: 'failed', error, free };
    this.show();
  }

  /** 끝난 것만 지운다. 받는 중이면 멈춘 뒤에 */
  private clear(stopped = false): void {
    if (this.getting && !stopped) return;
    this.get = null;
    this.show();
  }

  private signed(
    state: GithubView['account']['state'],
    code: string | null = null,
    error: string | null = null,
  ): void {
    this.account = { state, code, error };
    this.show();
  }

  private show(): void {
    this.needs.show(this.view());
  }

  private roots(): string[] {
    const files = this.needs.status()?.grants.filter((g) => g.hand === 'files') ?? [];
    return [...files.map((g) => g.target).filter(Boolean), this.needs.home.dir];
  }

  private static key(repo: string): string {
    return `github.com/${repo}`.toLowerCase();
  }

  private static blank(name: string): GetView {
    const none = { error: null, free: null, folder: null, projectId: null, note: null };
    return { name, to: '', own: false, step: 'check', percent: 0, ...none };
  }
}
