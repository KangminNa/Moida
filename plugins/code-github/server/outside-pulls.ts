import {
  Actor,
  Command,
  Conflict,
  Rule,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { PULL_TARGET } from './operations';
import { PullTakenView } from './outside-pull-views';
import { pulls, repos } from './schema';
import type { PullRow, RepoRow } from './tables';

// 바깥 PR의 머지 승인 (2026-12-10, docs/코드작업.md 9i).
//   Moda는 GitHub MCP(읽기 전용)로 PR을 읽고 판단한다. 머지는 MCP로 하지 않는다 (커넥터 도구는 부를 때마다 승인이 없다, 원칙 7).
//   code_pr_take가 Moida의 코드 작업이 열지 않은 PR(내 컴퓨터의 AI · 사람이 연 것)을 PR 표에 한 줄로 들이고,
//   Moda는 답의 pull_id · version으로 request_approval(code.pr.merge)을 올린다. 승인 뒤는 지금의 머지 작업 그대로다:
//   CI를 보고, 본 커밋(head_sha)이 아직 head일 때만 squash로 머지한다

const VERSION_MAX = 2_147_483_647;
const SHA = /^[0-9a-f]{40}$/;
const BRANCH = /^[A-Za-z0-9._/-]{1,255}$/;
const FULL_NAME = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

/** 표에 들일 PR (바깥 PR · 사람이 웹에서 연 PR) */
export type TakenPull = {
  repo: string;
  number: number;
  headSha: string;
  branch: string;
  title: string;
};

/** 이미 있는 줄을 그대로 다시 적을 때 (headSha만 바꿔 쓴다) */
export const taken = (pull: PullRow): TakenPull => ({
  repo: '',
  number: pull.number,
  headSha: pull.head_sha,
  branch: pull.branch,
  title: pull.title,
});

/** owner/이름 → 이 공간에 등록한 저장소 (보관한 것은 빼고). 주소 끝이 같은 것 */
export async function registered(
  work: Work,
  space: string,
  fullName: string,
  hint = 'repo_link로 먼저 이어 주세요',
): Promise<RepoRow> {
  if (!FULL_NAME.test(fullName)) throw new RuleViolation('저장소는 owner/이름 모양이에요');
  const tail = `/${fullName.toLowerCase()}`;
  const rows = await work.rows(repos, { space_id: space, archived_at: null });
  const repo = rows.find((r) =>
    r.url
      .toLowerCase()
      .replace(/\.git$/, '')
      .endsWith(tail),
  );
  if (!repo)
    throw new RuleViolation(`등록하지 않은 저장소예요: ${fullName}. ${hint}`).because(
      'repo_unknown',
    );
  return repo;
}

export function checkBranch(branch: string): void {
  if (!BRANCH.test(branch) || branch.includes('..'))
    throw new RuleViolation('브랜치 이름이 틀려요');
}

/**
 * 연 PR을 표에 한 줄로. 이미 있는 줄이면 그 줄: Moida의 코드 작업이 연 PR은 그대로,
 * 나머지는 head가 바뀌었으면 버전을 올리고 기다리던 승인을 거둔다
 */
export async function keepPull(
  work: Work,
  space: string,
  repo: RepoRow,
  input: TakenPull,
): Promise<PullRow> {
  const before = await work.row(pulls, { repo_id: repo.id, number: input.number });
  if (before?.task_id) return before;
  if (!before) {
    await work.insertRows(pulls, {
      space_id: space,
      repo_id: repo.id,
      branch: input.branch,
      number: input.number,
      url: `${repo.url.replace(/\.git$/, '')}/pull/${input.number}`,
      head_sha: input.headSha,
      title: input.title,
    });
  } else {
    if (before.status === 'merged') throw new RuleViolation('이미 머지한 PR이에요');
    const moved = before.head_sha !== input.headSha;
    if (moved && before.status === 'merging')
      throw new Conflict('머지하는 중이에요. 끝난 뒤 다시 읽어 주세요');
    await work.updateRows(
      pulls,
      {
        branch: input.branch,
        title: input.title || before.title,
        ...(moved
          ? {
              head_sha: input.headSha,
              status: 'open',
              version: before.version + 1,
              merge_error: null,
              ci: null,
              preview_url: null,
              ci_checked_at: null,
            }
          : {}),
        updated_at: Rule.now,
      },
      { id: before.id },
    );
    // 옛 커밋을 본 승인 카드는 거둔다 (승인해도 머지로 남지 않는다)
    if (moved) await work.withdrawApprovals(space, PULL_TARGET, before.id);
  }
  return (await work.row(pulls, { repo_id: repo.id, number: input.number })) as PullRow;
}

/**
 * MCP code_pr_take { repo, number, head_sha, branch, title? } (작업 토큰): 머지 승인을 올릴 PR 한 줄.
 * 이미 있는 줄이면 그 줄을 준다: Moida가 연 PR은 그대로, 바깥 PR은 head가 바뀌었으면 버전을 올리고 기다리던 승인을 거둔다
 */
export class TakePull extends Command<TakenPull> {
  readonly name = 'takePull';
  readonly allow = Actor.AGENT;

  input(raw: unknown): TakenPull {
    return this.fields(raw, (f) => ({
      repo: f.text('repo', 140),
      number: f.integer('number', 1, VERSION_MAX),
      headSha: f.text('head_sha', 40),
      branch: f.text('branch', 255),
      title: f.optionalText('title', 300) ?? '',
    }));
  }

  async run(work: Work, actor: Actor, input: TakenPull): Promise<PullTakenView> {
    const space = actor.requireSpace();
    if (!SHA.test(input.headSha)) throw new RuleViolation('head_sha는 커밋 해시 40자예요');
    checkBranch(input.branch);
    const repo = await registered(work, space, input.repo.trim());
    return new PullTakenView(await keepPull(work, space, repo, input));
  }
}
