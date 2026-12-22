import { type Git, GitError } from '../workspace/git';
import { CodeError } from './code-error';
import type { CodeFiles } from './code-files';
import type { CodeRepo } from './code-repo';

/** 이 폴더의 브랜치를 어디까지 올렸는가 */
export interface CodeShipState {
  readonly branch: string | null;
  readonly head: string | null;
  /** 마지막 커밋의 제목 (PR 제목의 처음 값) */
  readonly subject: string | null;
  /** 원격에 없는 커밋 수 */
  readonly ahead: number;
  /** 원격에 같은 이름의 브랜치가 있는가 */
  readonly pushed: boolean;
  /** 원격 저장소. 원격이 없으면 null */
  readonly repo: { readonly host: string; readonly name: string } | null;
  /** 원격의 기본 브랜치. 모르면 null */
  readonly base: string | null;
}

// 커밋과 올리기 (O3b 2026-12-22, docs/허브.md 5o). 웹에서 사람이 누른 것만 오고 AI는 끼지 않는다.
// 고른 파일만 커밋한다: 사람이 따로 담아 둔(staged) 다른 파일은 그대로 둔다. 올리기는 같은 이름의 브랜치로만,
// 강제로 덮지 않고, 원격의 기본 브랜치에는 올리지 않는다. 자격은 그 컴퓨터의 git 로그인
export class CodeShip {
  private static readonly SUBJECT = 200;
  private static readonly MAIN = ['main', 'master'];
  private static readonly LOGIN =
    /could not read (Username|Password)|Authentication failed|Permission denied|Host key verification failed|terminal prompts disabled/i;
  private static readonly BEHIND = /\[rejected\]|non-fast-forward|fetch first/i;
  private static readonly WHO =
    /tell me who you are|empty ident|unable to auto-detect email|auto-detection is disabled/i;

  constructor(
    private readonly git: Git,
    private readonly files: CodeFiles,
    private readonly repo: CodeRepo,
  ) {}

  async state(): Promise<CodeShipState> {
    await this.repo.base(null);
    const [branch, head, subject, remote] = await Promise.all([
      this.branch(),
      this.ask('rev-parse', '--verify', '--quiet', 'HEAD^{commit}'),
      this.ask('log', '-1', '--format=%s', 'HEAD'),
      this.remote(),
    ]);
    const mine = remote && branch ? `refs/remotes/${remote}/${branch}` : null;
    const pushed =
      mine !== null && (await this.ask('rev-parse', '--verify', '--quiet', mine)) !== null;
    const from = pushed ? [`^${mine}`] : remote ? ['--not', `--remotes=${remote}`] : [];
    const [ahead, repo, base] = await Promise.all([
      head ? this.ask('rev-list', '--count', 'HEAD', ...from) : null,
      remote ? this.address(remote) : null,
      remote ? this.ask('symbolic-ref', '--quiet', `refs/remotes/${remote}/HEAD`) : null,
    ]);
    return {
      branch,
      head: head || null,
      subject: subject?.slice(0, CodeShip.SUBJECT) || null,
      ahead: Number(ahead ?? 0),
      pushed,
      repo,
      base: base?.slice(`refs/remotes/${remote}/`.length) || null,
    };
  }

  /** 고른 파일의 지금 내용을 커밋 하나로. 저장소의 훅은 돌리지 않는다 */
  async commit(paths: readonly string[], message: string): Promise<CodeShipState> {
    for (const path of paths) await this.files.locate(path);
    if ((await this.branch()) === null) throw new CodeError('no_branch');
    const wanted = new Set(paths);
    const { files } = await this.repo.list(null);
    const changed = files.map((f) => f.path).filter((path) => wanted.has(path));
    if (changed.length === 0) throw new CodeError('nothing_to_commit');
    // 새 파일은 git에 이름만 먼저 알린다. 커밋하지 못하면 거둔다
    const fresh = (await this.repo.fresh()).filter((path) => wanted.has(path));
    if (fresh.length > 0) await this.on(fresh, 'add', '--intent-to-add');
    try {
      await this.on(changed, 'commit', '--quiet', '--only', '-m', message);
    } catch (error) {
      if (fresh.length > 0)
        await this.on(fresh, 'rm', '--cached', '--quiet', '--force').catch(() => {});
      if (error instanceof GitError && CodeShip.WHO.test(error.message))
        throw new CodeError('no_identity');
      throw error;
    }
    return this.state();
  }

  /** 지금 커밋을 원격의 같은 이름 브랜치로 */
  async push(): Promise<CodeShipState> {
    const { branch, head, repo } = await this.state();
    const remote = await this.remote();
    if (!branch || !head) throw new CodeError('no_branch');
    if (!remote || !repo) throw new CodeError('no_remote');
    const base = await this.guarded(() => this.defaultOf(remote));
    if (branch === base || CodeShip.MAIN.includes(branch)) throw new CodeError('default_branch');
    await this.guarded(() =>
      this.git.run(this.files.dir, [
        '-c',
        'advice.pushUpdateRejected=false',
        'push',
        '--quiet',
        '--no-follow-tags',
        '--recurse-submodules=no',
        remote,
        `${head}:refs/heads/${branch}`,
      ]),
    );
    // 가져오는 브랜치를 좁혀 둔 저장소에서도 올린 것을 알게 한다
    await this.ask('update-ref', `refs/remotes/${remote}/${branch}`, head);
    if ((await this.ask('config', `branch.${branch}.merge`)) === null)
      await this.ask('branch', '--quiet', `--set-upstream-to=${remote}/${branch}`, branch);
    return { ...(await this.state()), base };
  }

  /** 원격의 거절을 화면이 아는 까닭으로 */
  private async guarded<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof GitError)) throw error;
      if (CodeShip.LOGIN.test(error.message)) throw new CodeError('push_login');
      if (CodeShip.BEHIND.test(error.message)) throw new CodeError('push_behind');
      throw new CodeError('push_refused', error.message);
    }
  }

  /** 원격에 물어본 기본 브랜치. 빈 저장소면 null */
  private async defaultOf(remote: string): Promise<string | null> {
    const said = await this.git.run(this.files.dir, ['ls-remote', '--symref', remote, 'HEAD']);
    return /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(said)?.[1] ?? null;
  }

  private async branch(): Promise<string | null> {
    return (await this.ask('symbolic-ref', '--quiet', '--short', 'HEAD')) || null;
  }

  /** 올릴 원격: origin, 없으면 하나뿐인 것 */
  private async remote(): Promise<string | null> {
    const names = ((await this.ask('remote')) ?? '').split('\n').filter(Boolean);
    return names.includes('origin') ? 'origin' : names.length === 1 ? (names[0] ?? null) : null;
  }

  /** 주소에서 호스트와 owner/이름만. 주소에 든 자격은 내보내지 않는다 */
  private async address(remote: string): Promise<CodeShipState['repo']> {
    const url = (await this.ask('remote', 'get-url', '--push', remote)) ?? '';
    const found =
      /^(?:https?|ssh|git):\/\/(?:[^/@]*@)?([^/:]+)(?::\d+)?\/(.+?)(?:\.git)?\/?$/.exec(url) ??
      /^(?:[^@/\s]+@)?([^:/\s]{2,}):(?!\/)(.+?)(?:\.git)?\/?$/.exec(url);
    if (!found) return { host: '', name: '' };
    return { host: (found[1] as string).slice(0, 250), name: (found[2] as string).slice(0, 250) };
  }

  /** 경로를 글자 그대로 넘긴다. 많아도 명령 줄 길이에 걸리지 않게 표준 입력으로 */
  private on(paths: readonly string[], ...args: string[]): Promise<string> {
    return this.git.run(
      this.files.dir,
      ['--literal-pathspecs', ...args, '--pathspec-from-file=-', '--pathspec-file-nul'],
      paths.join('\0'),
    );
  }

  private ask(...args: string[]): Promise<string | null> {
    return this.git.ask(this.files.dir, args);
  }
}
