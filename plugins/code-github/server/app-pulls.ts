import {
  Actor,
  Command,
  Forbidden,
  Operation,
  type OwnCall,
  Read,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { FollowPull } from './follow-switch';
import type { ForgeSource } from './forge.gateway';
import { refused, registerRepo } from './github-repos';
import { checkBranch, knownRepo, pullForge } from './outside-pulls';
import { sidesOf } from './repairs';
import { pulls } from './schema';
import type { PullRow } from './tables';
import { MergeReportedView, PullView } from './views';

// Moida 앱에서 여는 PR (2026-12-29, docs/허브.md 5d-4). 커밋과 올리기는 앱이 그 컴퓨터의 git으로 이미 했고,
// 여기서는 서버에 둔 GitHub 토큰으로 PR만 연다. 토큰은 앱에 주지 않는다.
// 앱 기기의 토큰으로만 부르는 경로(/api/p/code-github/app/…)이고 MCP 도구로 열지 않아 AI에게는 보이지 않는다.
// 머지는 이 길에 없다: 관리자가 웹에서

/** 관리자의 앱만. 팀원의 앱은 그 사람의 GitHub 로그인으로 브라우저에서 연다 */
export function assertAdminApp(actor: Actor, what = 'PR을 열어요'): void {
  if (actor.kind !== 'device' || actor.ownerId !== null)
    throw new Forbidden('owner', `관리자의 앱에서만 ${what}`);
}

/** 브랜치 하나의 PR과 PR이 합쳐질 브랜치 (앱) */
class AppPullView {
  constructor(
    private readonly pull: PullView | null,
    private readonly base: string | null,
  ) {}

  toJSON() {
    return { pull: this.pull?.toJSON() ?? null, base: this.base };
  }
}

type LookInput = { repo: string; branch: string };

/**
 * GET /api/p/code-github/app/pulls?repo=owner/이름&branch= (앱): 그 브랜치의 PR 하나.
 * 열려 있거나 머지하는 중인 것, 없으면 마지막에 닫힌 것. 등록하지 않은 저장소면 null
 */
export class AppPull extends Read<LookInput> {
  readonly name = 'appPull';
  readonly allow = Actor.HUB;

  input(raw: unknown): LookInput {
    return this.fields(raw, (f) => ({
      repo: f.text('repo', 140).trim(),
      branch: f.text('branch', 255),
    }));
  }

  async run(work: Work, actor: Actor, input: LookInput): Promise<AppPullView> {
    assertAdminApp(actor);
    const repo = await knownRepo(work, actor.requireSpace(), input.repo);
    if (!repo) return new AppPullView(null, null);
    const [row] = await work.sql<PullRow[]>`
      SELECT * FROM code_github.pulls
      WHERE repo_id = ${repo.id} AND branch = ${input.branch}
      ORDER BY (status IN ('open', 'merging')) DESC, id DESC LIMIT 1`;
    if (!row) return new AppPullView(null, repo.base);
    const sides = await sidesOf(work, [row]);
    return new AppPullView(new PullView(row, repo.name, sides.get(row.id)), repo.base);
  }
}

type OpenInput = {
  chatId: string;
  repo: string;
  branch: string;
  title: string;
  body: string;
  follow: boolean;
};

/**
 * POST /api/p/code-github/app/pulls { chatId, repo, branch, title, body?, follow } (앱): PR 하나.
 * 이미 열린 PR이 있으면 그 PR에 새 커밋을 알린다. 등록하지 않은 저장소는 토큰으로 볼 수 있으면 등록한다
 */
export class AppPullOpen extends Read<OpenInput> {
  readonly name = 'appPullOpen';
  readonly allow = Actor.HUB;

  constructor(
    private readonly forges: ForgeSource,
    private readonly own: OwnCall,
  ) {
    super();
  }

  input(raw: unknown): OpenInput {
    return this.fields(raw, (f) => ({
      chatId: f.uuid('chatId'),
      repo: f.text('repo', 140).trim(),
      branch: f.text('branch', 255),
      title: f.text('title', 250).trim(),
      body: f.optionalText('body', 60_000) ?? '',
      follow: f.boolean('follow'),
    }));
  }

  async run(work: Work, actor: Actor, input: OpenInput): Promise<AppPullView> {
    assertAdminApp(actor);
    const spaceId = actor.requireSpace();
    const { chatId, branch, title, body, follow } = input;
    checkBranch(branch);
    await this.own('appChat', { spaceId, chatId, deviceId: actor.id });
    const forge = await pullForge(this.forges, spaceId);
    if (!(await knownRepo(work, spaceId, input.repo))) {
      const remote = await forge.repo(input.repo).catch(refused);
      const { fullName, url, defaultBranch } = remote;
      await this.own('appRepo', { spaceId, fullName, url, base: defaultBranch });
    }
    const repo = await knownRepo(work, spaceId, input.repo);
    if (!repo) throw new RuleViolation('이름이 바뀐 저장소예요').because('repo_unknown');
    if (branch === repo.base)
      throw new RuleViolation('기준 브랜치에서는 PR을 만들 수 없어요').because('base_branch');
    const pull = await forge.ensure(repo.url, branch, repo.base, title, body).catch(refused);
    const kept = { spaceId, repo: input.repo, branch, ...pull, chatId, follow };
    return new AppPullView((await this.own('keepOpened', kept)) as PullView, repo.base);
  }
}

/** 자기 동작: 이 앱이 켜진 컴퓨터의 폴더에서 일하는 세션인가 (다른 컴퓨터의 세션 이름으로 PR을 열지 못하게) */
export class AppChat extends Command<{ spaceId: string; chatId: string; deviceId: string }> {
  readonly name = 'appChat';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown) {
    return this.fields(raw, (f) => ({
      spaceId: f.uuid('spaceId'),
      chatId: f.uuid('chatId'),
      deviceId: f.uuid('deviceId'),
    }));
  }

  async run(
    work: Work,
    _actor: Actor,
    input: { spaceId: string; chatId: string; deviceId: string },
  ) {
    if (!(await work.follow.onDevice(input.spaceId, input.chatId, input.deviceId)))
      throw new RuleViolation('이 컴퓨터의 폴더에서 일하는 작업이 아니에요').because('other_chat');
    return new MergeReportedView(true);
  }
}

type RepoInput = { spaceId: string; fullName: string; url: string; base: string };

/** 자기 동작: 토큰으로 본 저장소를 등록한다 (이미 있으면 그대로) */
export class AppRepo extends Command<RepoInput> {
  readonly name = 'appRepo';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): RepoInput {
    return this.fields(raw, (f) => ({
      spaceId: f.uuid('spaceId'),
      fullName: f.text('fullName', 140),
      url: f.text('url', 500),
      base: f.text('base', 100),
    }));
  }

  async run(work: Work, _actor: Actor, input: RepoInput) {
    const { created } = await registerRepo(work, input.spaceId, input);
    return new MergeReportedView(created);
  }
}

type FollowInput = ReturnType<FollowPull['input']>;

/** PATCH /api/p/code-github/app/pulls/:id { follow, chatId } (앱): CI가 떨어지면 이어 고치기 켜기 · 끄기 */
export class AppPullFollow extends FollowPull {
  override readonly name: string = 'appPullFollow';
  override readonly allow: string = Actor.HUB;

  override input(raw: unknown): FollowInput {
    return this.fields(raw, (f) => ({
      id: f.uuid('id'),
      follow: f.boolean('follow'),
      followReviews: null,
      chatId: f.uuid('chatId'),
    }));
  }

  override async run(work: Work, actor: Actor, input: FollowInput): Promise<PullView> {
    assertAdminApp(actor);
    if (!(await work.follow.onDevice(actor.requireSpace(), input.chatId, actor.id ?? '')))
      throw new RuleViolation('이 컴퓨터의 폴더에서 일하는 작업이 아니에요').because('other_chat');
    return super.run(work, actor, input);
  }
}
