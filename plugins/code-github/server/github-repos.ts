import {
  Actor,
  Command,
  Operation,
  type OwnCall,
  Read,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { ForgeRefused, type ForgeSource, type RemoteRepo } from './forge.gateway';
import { onceKey } from './once-key';
import { RemoteRepos } from './remote-repos';
import { GithubRepoListView, GithubRepoView, RepoLinkedView } from './repo-ask-views';
import { repoAsks, repos } from './schema';
import type { RepoAskRow, RepoRow } from './tables';

// GitHub 연결을 대화로 (2026-12-07, docs/코드작업.md 9h): Moda가 MCP 목록의 GitHub 토큰으로 관리자의 저장소를 보고
// 대화의 프로젝트에 잇는다. 관리자가 움직이지 않는다.
//   github_repos  토큰으로 보이는 저장소 (등록했는지와 함께)
//   repo_link     저장소 하나를 (없으면 등록하고) 대화의 프로젝트에 잇는다. 승인 없음, 관리자에게 기록 알림.
//                 이미 다른 저장소가 이어져 있으면 덮지 않고(원칙 3) 요청 한 줄을 남긴다 → code_repo_link(Moda가 승인)
// GitHub를 부르는 동안 트랜잭션을 열지 않게 읽기 동작에서 부르고, 적기는 자기 동작 linkRepo(own, 짧은 트랜잭션)로 한다

const NO_TOKEN = 'GitHub 토큰이 없어요. 설정 › 연결 › MCP의 GitHub에 넣어 주세요';
const NO_PROJECT = '프로젝트에 묶인 대화에서만 저장소를 이어요';
const LIST_MAX = 30;

/** 토큰의 GitHub 길. 없으면 422 */
async function forgeOf(forges: ForgeSource, spaceId: string) {
  const forge = await forges.of(spaceId);
  if (!forge) throw new RuleViolation(NO_TOKEN).because('no_token');
  return forge;
}

/** GitHub의 거절(권한 · 없음)을 까닭과 함께 422로 */
export function refused(error: unknown): never {
  if (error instanceof ForgeRefused)
    throw new RuleViolation(error.message).because('forge_refused');
  throw error;
}

/** 그 주소의 등록한 저장소. 없으면 등록한다 (이름은 owner/이름, 기준 가지는 GitHub의 기본 가지) */
export async function registerRepo(
  work: Work,
  spaceId: string,
  remote: { fullName: string; url: string; base: string },
): Promise<{ repo: RepoRow; created: boolean }> {
  const live = await work.rows(repos, { space_id: spaceId, archived_at: null });
  const found = live.find((r) => RemoteRepos.key(r.url) === RemoteRepos.key(remote.url));
  if (found) return { repo: found, created: false };
  await work.insertRows(repos, {
    space_id: spaceId,
    name: remote.fullName.slice(0, 60),
    url: remote.url,
    base: remote.base,
    setup: '',
    checks: [],
  });
  const repo = await work.row(repos, { space_id: spaceId, url: remote.url, archived_at: null });
  return { repo: repo as RepoRow, created: true };
}

/** github_repos { query? } (작업 토큰): 토큰으로 보이는 저장소, 최근 push 순 30개. query는 이름에 든 글자 */
export class GithubRepos extends Read<{ query: string }> {
  readonly name = 'githubRepos';
  readonly allow = Actor.AGENT;

  constructor(private readonly forges: ForgeSource) {
    super();
  }

  input(raw: unknown): { query: string } {
    return this.fields(raw, (f) => ({ query: (f.optionalText('query', 100) ?? '').trim() }));
  }

  async run(work: Work, actor: Actor, input: { query: string }): Promise<GithubRepoListView> {
    const spaceId = actor.requireSpace();
    const forge = await forgeOf(this.forges, spaceId);
    const remote = await forge.listRepos().catch(refused);
    const q = input.query.toLowerCase();
    const matched = remote.filter((r) => !q || r.fullName.toLowerCase().includes(q));
    const known = await work.rows(repos, { space_id: spaceId, archived_at: null });
    const idOf = new Map(known.map((r) => [RemoteRepos.key(r.url), r.id]));
    return new GithubRepoListView(
      matched
        .slice(0, LIST_MAX)
        .map(
          (r) =>
            new GithubRepoView(
              r.fullName,
              r.url,
              r.isPrivate,
              r.defaultBranch,
              idOf.get(RemoteRepos.key(r.url)) ?? null,
            ),
        ),
      matched.length > LIST_MAX,
    );
  }
}

type LinkInput = { requestId: string; repo: string };

/** repo_link { request_id, repo: "owner/이름" } (작업 토큰): 대화의 프로젝트에 잇는다 */
export class RepoLink extends Read<LinkInput> {
  readonly name = 'repoLink';
  readonly allow = Actor.AGENT;

  constructor(
    private readonly forges: ForgeSource,
    private readonly own: OwnCall,
  ) {
    super();
  }

  input(raw: unknown): LinkInput {
    return this.fields(raw, (f) => ({
      requestId: f.text('request_id', 100),
      repo: f.text('repo', 140).trim(),
    }));
  }

  async run(work: Work, actor: Actor, input: LinkInput): Promise<RepoLinkedView> {
    const spaceId = actor.requireSpace();
    const askedBy = actor.id;
    if (!askedBy) throw new RuleViolation('에이전트의 일에서만 이어요');
    const here = await work.projectHere();
    if (!here) throw new RuleViolation(NO_PROJECT).because('no_project');
    const forge = await forgeOf(this.forges, spaceId);
    const remote: RemoteRepo = await forge.repo(input.repo).catch(refused);
    // own은 동작의 View를 그대로 돌려준다 (LinkRepo의 RepoLinkedView)
    return (await this.own('linkRepo', {
      spaceId,
      projectId: here.projectId,
      askedBy,
      requestId: onceKey(actor, input.requestId, [here.projectId, remote.fullName]),
      fullName: remote.fullName,
      url: remote.url,
      base: remote.defaultBranch,
    })) as RepoLinkedView;
  }
}

type LinkSave = {
  spaceId: string;
  projectId: string;
  askedBy: string;
  requestId: string;
  fullName: string;
  url: string;
  base: string;
};

/** 자기 동작 (repo_link의 적기): 등록 → 잇기. 다른 저장소가 이어져 있으면 잇기 요청 한 줄 */
export class LinkRepo extends Command<LinkSave> {
  readonly name = 'linkRepo';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): LinkSave {
    return this.fields(raw, (f) => ({
      spaceId: f.uuid('spaceId'),
      projectId: f.uuid('projectId'),
      askedBy: f.uuid('askedBy'),
      requestId: f.text('requestId', 100),
      fullName: f.text('fullName', 140),
      url: f.text('url', 500),
      base: f.text('base', 100),
    }));
  }

  async run(work: Work, _actor: Actor, input: LinkSave): Promise<RepoLinkedView> {
    const { repo, created } = await registerRepo(work, input.spaceId, input);
    const linked = await work.linkProjectRepo(input.spaceId, input.projectId, repo.id, false);
    if (linked !== 'taken')
      return new RepoLinkedView(repo.id, input.projectId, created, linked, null);
    const once = { space_id: input.spaceId, asked_by: input.askedBy, request_id: input.requestId };
    if (!(await work.exists(repoAsks, once)))
      await work.insertRows(repoAsks, {
        ...once,
        kind: 'link',
        project_id: input.projectId,
        name: input.fullName,
        repo_id: repo.id,
      });
    const ask = (await work.row(repoAsks, once)) as RepoAskRow;
    return new RepoLinkedView(repo.id, input.projectId, created, 'needs_approval', ask);
  }
}
