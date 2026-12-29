import type { CodeRefusal } from '../code/code-error';
import type { CodeChange } from '../code/code-repo';
import type { CodeShipState } from '../code/code-ship';
import type { AppPulls, PullSight } from './app-pulls';
import type { ShipAct } from './ship-words';

/** 이 컴퓨터의 git에 시키는 것 하나 (CodeDesk.ship) */
export interface ShipAsk {
  readonly op: 'changes' | 'ship' | 'commit' | 'push';
  readonly paths?: readonly string[];
  readonly text?: string;
}
export type ShipGit = (dir: string, ask: ShipAsk) => Promise<ShipAnswer>;
export interface ShipAnswer {
  readonly refused?: unknown;
  readonly message?: unknown;
  readonly value?: unknown;
}

export interface ShipWish {
  readonly act: ShipAct;
  /** 커밋할 파일. null이면 except를 뺀 모두 */
  readonly files: readonly string[] | null;
  /** 뺄 파일 · 폴더 */
  readonly except: readonly string[];
  /** 커밋 메시지와 PR 제목 */
  readonly title: string;
  readonly body: string;
  /** null이면 바꾸지 않는다 */
  readonly follow: boolean | null;
}

export interface ShipStep {
  readonly act: ShipAct;
  /** hand: 여기서부터는 사람이 GitHub에서 */
  readonly state: 'run' | 'ok' | 'fail' | 'hand';
  readonly note: string | null;
}

export interface ShipEnd {
  readonly error: string | null;
  /** 브라우저에서 PR을 마저 여는 주소 */
  readonly open: string | null;
  /** 연 PR. 열지 않았으면 null */
  readonly pull: PullSight | null;
}

export interface ShipSpot {
  readonly state: CodeShipState;
  /** 아직 커밋하지 않은 것 */
  readonly files: readonly CodeChange[];
  readonly more: boolean;
}

/** 앱 화면의 말. 없는 까닭은 git이 한 말을 그대로 */
const WHY: Partial<Record<CodeRefusal, string>> = {
  not_granted: '파일 쓰기를 허용한 폴더가 아니에요',
  no_folder: '폴더를 찾지 못했어요',
  no_git: '이 컴퓨터에 git이 없어요',
  not_a_repo: 'git 저장소가 아니에요',
  secret_file: '비밀값이 든 파일은 커밋하지 않아요',
  no_branch: '브랜치 위에 있지 않은 폴더예요. 브랜치를 만든 뒤에 해 주세요',
  nothing_to_commit: '커밋할 것이 없어요',
  no_identity: '이 컴퓨터의 git에 이름과 메일이 없어요 (git config user.name · user.email)',
  no_remote: '올릴 원격 저장소가 없어요 (origin)',
  default_branch: '기본 브랜치에는 올리지 않아요. 사본이나 다른 브랜치에서 해 주세요',
  push_login: '이 컴퓨터의 git이 원격 저장소에 로그인하지 못했어요',
  push_behind: '원격 브랜치에 이 컴퓨터에 없는 커밋이 있어요. 가져와 합친 뒤에 올려 주세요',
};

class ShipStop extends Error {}

// 커밋 → 올리기 → PR (2026-12-29, docs/허브.md 5d-4장). 앞 두 단계는 이 컴퓨터의 git, PR은 서버의 GitHub 토큰으로.
// 어디까지 했는지 따로 적지 않는다: 단계마다 git과 GitHub의 지금을 보고 이미 된 것은 넘어가므로, 멈춘 뒤 다시 하면 그 단계부터 된다
export class ShipRun {
  private static readonly GITHUB = 'github.com';
  private static readonly URL_BODY = 1_500;
  private steps: ShipStep[] = [];

  constructor(
    private readonly git: ShipGit,
    private readonly pulls: Pick<AppPulls, 'open' | 'follow'>,
    private readonly dir: string,
    private readonly show: (steps: readonly ShipStep[]) => void,
  ) {}

  async go(chatId: string, wish: ShipWish): Promise<ShipEnd> {
    try {
      const spot = await ShipRun.spot(this.git, this.dir);
      let at = await this.commit(spot, wish);
      if (wish.act === 'commit') return ShipRun.END;
      at = await this.push(at);
      if (wish.act === 'push') return ShipRun.END;
      return await this.pull(chatId, at, wish);
    } catch (error) {
      if (!(error instanceof ShipStop)) throw error;
      const last = this.steps.at(-1);
      if (last?.state === 'run') this.done('fail', null);
      return { ...ShipRun.END, error: error.message };
    }
  }

  private static readonly END: ShipEnd = { error: null, open: null, pull: null };

  /** 지금 어디까지 와 있나. 볼 수 없으면 까닭을 던진다 */
  static async spot(git: ShipGit, dir: string): Promise<ShipSpot> {
    const [changes, ship] = await Promise.all([
      git(dir, { op: 'changes' }),
      git(dir, { op: 'ship' }),
    ]);
    const { files, more } = ShipRun.value(changes) as unknown as ShipSpot;
    return { files, more, state: ShipRun.state(ship) };
  }

  static why(error: unknown): string {
    return error instanceof ShipStop ? error.message : '읽지 못했어요. 잠시 뒤 다시 해 주세요';
  }

  /** 뺄 이름인가: 그 파일이거나 그 폴더 안 */
  static covers(name: string, path: string): boolean {
    const at = name.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
    return at !== '' && (path === at || path.startsWith(`${at}/`));
  }

  private async commit({ files, more, state }: ShipSpot, wish: ShipWish): Promise<CodeShipState> {
    this.begin('commit');
    const open = files.filter((f) => !f.secret).map((f) => f.path);
    const { files: chosen, except } = wish;
    if (chosen === null && more)
      throw new ShipStop('바뀐 파일이 너무 많아요. 커밋할 파일을 골라 주세요');
    const paths = open.filter((p) =>
      chosen ? chosen.includes(p) : !except.some((name) => ShipRun.covers(name, p)),
    );
    if (paths.length === 0) {
      if (wish.act === 'commit' || (state.ahead === 0 && !state.pushed))
        throw new ShipStop(WHY.nothing_to_commit);
      this.done('ok', '이미 했어요');
      return state;
    }
    const text = wish.title;
    const next = ShipRun.state(await this.git(this.dir, { op: 'commit', paths, text }));
    this.done('ok', `파일 ${paths.length}개`);
    return next;
  }

  private async push(at: CodeShipState): Promise<CodeShipState> {
    this.begin('push');
    if (at.pushed && at.ahead === 0) {
      this.done('ok', '이미 했어요');
      return at;
    }
    const next = ShipRun.state(await this.git(this.dir, { op: 'push' }));
    this.done('ok', next.branch);
    return next;
  }

  private async pull(chatId: string, at: CodeShipState, wish: ShipWish): Promise<ShipEnd> {
    this.begin('pr');
    const { repo, branch } = at;
    if (!repo || !branch || repo.host.toLowerCase() !== ShipRun.GITHUB) {
      this.done('hand', 'GitHub 저장소가 아니라 올리기까지 했어요');
      return ShipRun.END;
    }
    const { title, body, follow } = wish;
    const said = { chatId, repo: repo.name, branch, title, body, follow: follow ?? false };
    const got = await this.pulls.open(said);
    if ('refused' in got) {
      const open = ShipRun.compare(at, wish);
      const { byHand, message } = got.refused;
      this.done(byHand ? 'hand' : 'fail', byHand ? 'GitHub에서 마저 열어요' : null);
      return { ...ShipRun.END, open, error: byHand ? null : message };
    }
    const { pull } = got;
    this.done('ok', pull && `#${pull.number}`);
    if (!pull || follow === null || pull.follow.on === follow) return { ...ShipRun.END, pull };
    // 이미 열려 있던 PR이면 이어 고치기만 맞춘다. PR은 열렸으므로 이것이 안 되어도 실패가 아니다
    const turned = await this.pulls.follow(pull.id, chatId, follow);
    if ('refused' in turned) return { ...ShipRun.END, pull, error: turned.refused.message };
    return { ...ShipRun.END, pull: { ...(turned.pull ?? pull), base: pull.base } };
  }

  /** GitHub의 PR 쓰기 화면. 연 사람의 로그인으로 쓴다 */
  private static compare({ repo, branch, base }: CodeShipState, wish: ShipWish): string {
    const at = (name: string) => encodeURIComponent(name).replaceAll('%2F', '/');
    const body = wish.body.slice(0, ShipRun.URL_BODY);
    const query = new URLSearchParams({ expand: '1', title: wish.title, body });
    const range = base ? `${at(base)}...${at(branch ?? '')}` : at(branch ?? '');
    return `https://${ShipRun.GITHUB}/${at(repo?.name ?? '')}/compare/${range}?${query}`;
  }

  private static state(answer: ShipAnswer): CodeShipState {
    return ShipRun.value(answer).ship as CodeShipState;
  }

  private static value({ refused, message, value }: ShipAnswer): Record<string, unknown> {
    if (!refused) return value as Record<string, unknown>;
    const said = typeof message === 'string' ? message : '';
    throw new ShipStop(WHY[refused as CodeRefusal] ?? (said || '하지 못했어요'));
  }

  private begin(act: ShipAct): void {
    this.steps = [...this.steps, { act, state: 'run', note: null }];
    this.show(this.steps);
  }

  private done(state: ShipStep['state'], note: string | null): void {
    const last = this.steps.at(-1);
    if (last) this.steps = [...this.steps.slice(0, -1), { ...last, state, note }];
    this.show(this.steps);
  }
}
