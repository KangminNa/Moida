import { isCheckConfig } from '../workspace/check-config';
import { CheckTree } from '../workspace/check-tree';
import { type Git, GitError } from '../workspace/git';
import { embedded } from '../workspace/git-dir';
import { type RemoteAddress, RepoRemote } from '../workspace/repo-remote';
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
  readonly repo: RemoteAddress | null;
  /** 원격의 기본 브랜치. 모르면 null */
  readonly base: string | null;
}

/** 이어 고친 회차의 커밋: PR의 커밋 · 회차를 시작할 때의 커밋 · 끝났을 때의 커밋 */
interface FixRange {
  readonly from: string;
  readonly start: string;
  readonly to: string;
}

// 커밋과 올리기 (O3b 2026-12-22, docs/허브.md 5o). 웹에서 사람이 누른 것만 오고 AI는 끼지 않는다.
// 고른 파일만 커밋한다: 사람이 따로 담아 둔(staged) 다른 파일은 그대로 둔다. 올리기는 같은 이름의 브랜치로만,
// 강제로 덮지 않고, 원격의 기본 브랜치에는 올리지 않는다. 자격은 그 컴퓨터의 git 로그인
export class CodeShip {
  private static readonly SUBJECT = 200;
  private static readonly MAIN = ['main', 'master'];
  private static readonly BEHIND = /\[rejected\]|non-fast-forward|fetch first/i;
  private static readonly COMMIT = /^[0-9a-f]{40,64}$/;
  private static readonly WHO =
    /tell me who you are|empty ident|unable to auto-detect email|auto-detection is disabled/i;

  private readonly remotes: RepoRemote;

  constructor(
    private readonly git: Git,
    private readonly files: CodeFiles,
    private readonly repo: CodeRepo,
  ) {
    this.remotes = new RepoRemote(git, files.dir);
  }

  async state(): Promise<CodeShipState> {
    await this.repo.base(null);
    const [branch, head, subject, remote] = await Promise.all([
      this.branch(),
      this.ask('rev-parse', '--verify', '--quiet', 'HEAD^{commit}'),
      this.ask('log', '-1', '--format=%s', 'HEAD'),
      this.remotes.name(),
    ]);
    const [{ pushed, ahead }, repo, base] = await Promise.all([
      this.remotes.progress(remote, branch, 'HEAD'),
      remote ? this.remotes.address(remote) : null,
      remote ? this.ask('symbolic-ref', '--quiet', `refs/remotes/${remote}/HEAD`) : null,
    ]);
    return {
      branch,
      head: head || null,
      subject: subject?.slice(0, CodeShip.SUBJECT) || null,
      ahead,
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
    const inner = changed.find((path) => embedded(this.files.dir, path));
    if (inner)
      throw new GitError(`안에 따로 든 저장소는 담지 않아요. 직접 커밋해 주세요: ${inner}`);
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
    const { branch, head } = await this.state();
    if (!branch || !head) throw new CodeError('no_branch');
    return this.send(branch, head);
  }

  /** onto를 주면 원격 브랜치가 그 커밋일 때만 올린다. 그 위에 쌓인 것만 올리므로 덮어쓰는 일은 없다 */
  private async send(branch: string, head: string, onto?: string): Promise<CodeShipState> {
    const remote = await this.remotes.name();
    if (!remote) throw new CodeError('no_remote');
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
        ...(onto ? [`--force-with-lease=refs/heads/${branch}:${onto}`] : []),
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

  /**
   * CI 실패를 고친 회차의 커밋만 (O6a 2026-12-23, docs/허브.md 5w): 사람이 PR에서 켜 둔 동안 서버가 부른다.
   * from 위에 쌓은 것이고 그 PR의 브랜치 · 저장소일 때, to까지만 올린다 (2026-12-24). 그 뒤에 사람이 더한 커밋은 올리지 않는다.
   * 회차를 시작할 때 이미 PR에 없는 커밋이 있었거나, 테스트를 고치거나 지웠거나 검사 설정(isCheckConfig)이 바뀌었으면 사람이 보고 올린다
   */
  async pushFix(
    branch: string,
    repo: string,
    { from, start, to }: FixRange,
  ): Promise<CodeShipState> {
    if ((await this.branch()) !== branch) throw new CodeError('other_branch');
    if (!(await this.remotes.same(repo))) throw new CodeError('other_repo');
    if (to === from) throw new CodeError('nothing_new');
    if (!(await this.within(from, to)) || !(await this.within(to, 'HEAD')))
      throw new CodeError('moved');
    if (!(await this.within(start, from))) throw new CodeError('unpushed');
    const tests = (await this.changed(from, to, 'MDT')).some((path) => CheckTree.isTest(path));
    const config = (await this.changed(from, to, 'AMDT')).some((p) => isCheckConfig(p));
    if (tests || config) throw new CodeError('needs_person');
    return { ...(await this.send(branch, to, from)), head: to };
  }

  /** ref의 역사에 그 커밋이 있는가 (같은 커밋이어도) */
  private async within(commit: string, ref: string): Promise<boolean> {
    if (!CodeShip.COMMIT.test(commit)) return false;
    return (await this.ask('merge-base', '--is-ancestor', commit, ref)) !== null;
  }

  private async changed(from: string, to: string, kinds: string): Promise<string[]> {
    const args = ['diff', '--name-only', '-z', '--no-renames', `--diff-filter=${kinds}`];
    const out = await this.git.run(this.files.dir, [...args, from, to, '--']);
    return out.split('\0').filter(Boolean);
  }

  /** 원격의 거절을 화면이 아는 까닭으로 */
  private async guarded<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (!(error instanceof GitError)) throw error;
      if (RepoRemote.LOGIN.test(error.message)) throw new CodeError('push_login');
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
