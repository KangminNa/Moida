import {
  type Actor,
  Command,
  Conflict,
  type FollowPush,
  NotFound,
  Operation,
  Rule,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { repoOf } from './code-task';
import { FollowPolicy } from './follow.policy';
import { tellHeld, tellPassed, tellStopped } from './follow-notes';
import { FollowQueueView } from './follow-views';
import type { FailedCheck, PullFailure } from './forge-check.gateway';
import { keepPull } from './outside-pulls';
import { pullRepairs, pulls } from './schema';
import type { PullRepairRow, PullRow } from './tables';
import { MergeReportedView, PullView } from './views';

// CI 실패 이어 고치기 (O6a 2026-12-23, docs/허브.md 5w): PR을 연 세션에 떨어진 검사를 넣고, Moda가 고친 커밋을 앱이 그 PR에 올린다.
// 반복 작업 FollowJob이 30초마다 claimFollows로 할 일을 받아 stepFollow · takeFailure · passFollow를 부른다.
// GitHub는 반복 작업이 트랜잭션 밖에서 부른다. 세션 · 컴퓨터는 work.follow(플러그인 API 0.40)로만 닿는다

const LIVE = ['asked', 'fixing', 'pushing', 'held'];

type FollowRow = {
  id: string;
  space_id: string;
  number: number;
  head_sha: string;
  url: string;
  base: string;
  next: 'step' | 'read' | 'pass';
};

/** 지금 할 일이 있는 PR (서버 자신) */
export class ClaimFollows extends Command<Record<string, never>> {
  readonly name = 'claimFollows';
  readonly allow = Operation.SYSTEM;

  input(): Record<string, never> {
    return {};
  }

  async run(work: Work): Promise<FollowQueueView> {
    const rows = await work.sql<FollowRow[]>`
      SELECT * FROM (
        SELECT p.id, p.space_id, p.number, p.head_sha, r.url, r.base, p.updated_at,
          CASE
            WHEN EXISTS (SELECT 1 FROM code_github.pull_repairs f
              WHERE f.pull_id = p.id AND f.status = ANY(${LIVE}::text[])) THEN 'step'
            WHEN p.ci = 'failure' THEN 'read'
            WHEN p.ci = 'success' AND p.follow_passed IS DISTINCT FROM p.head_sha
              AND EXISTS (SELECT 1 FROM code_github.pull_repairs f
                WHERE f.pull_id = p.id AND f.status = 'pushed' AND f.created_at >= p.followed_at)
              THEN 'pass'
          END AS next
        FROM code_github.pulls p JOIN code_github.repos r ON r.id = p.repo_id
        WHERE p.status = 'open' AND p.followed_at IS NOT NULL AND p.follow_stop IS NULL
      ) due WHERE next IS NOT NULL ORDER BY updated_at DESC LIMIT 30`;
    return new FollowQueueView(rows);
  }
}

/** 고치는 중인 것을 한 걸음: 세션에 넣기 → 끝나기를 기다리기 → 앱에 올리기 */
export class StepFollow extends Command<{ pullId: string }> {
  readonly name = 'stepFollow';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): { pullId: string } {
    return this.fields(raw, (f) => ({ pullId: f.uuid('pullId') }));
  }

  async run(work: Work, _actor: Actor, input: { pullId: string }): Promise<MergeReportedView> {
    const pull = await following(work, input.pullId);
    const repair = pull && (await liveRepair(work, pull.id));
    if (!pull?.chat_id || !repair) return new MergeReportedView(false);
    if (pull.head_sha !== repair.head_sha && ['asked', 'held'].includes(repair.status)) {
      // 아직 맡기지 않았으면 옛 커밋의 실패라 버리고, 사람이 보고 올렸으면 올린 것으로
      const held = repair.status === 'held';
      await mark(work, repair, held ? 'pushed' : 'stopped', held ? pull.head_sha : null);
      return new MergeReportedView(true);
    }
    if (repair.status === 'held') return new MergeReportedView(false);
    if (repair.status !== 'pushing') {
      const state = await work.follow.turn(pull.space_id, pull.chat_id, `ci:${repair.id}`, {
        branch: pull.branch,
        checks: repair.checks as { name: string; output: string }[],
        attempt: repair.attempt,
        max: FollowPolicy.MAX,
      });
      if (state === 'busy') return new MergeReportedView(false);
      if (state === 'failed' || state === 'gone') {
        await stop(work, pull, repair, state === 'gone' ? 'gone' : 'turn_failed');
        return new MergeReportedView(true);
      }
      await mark(work, repair, state === 'done' ? 'pushing' : 'fixing');
      if (state === 'working') return new MergeReportedView(true);
    }
    await this.push(work, pull, pull.chat_id, repair);
    return new MergeReportedView(true);
  }

  private async push(
    work: Work,
    pull: PullRow,
    chatId: string,
    repair: PullRepairRow,
  ): Promise<void> {
    const repo = await repoOf(work, pull.space_id, pull.repo_id);
    const done: FollowPush = await work.follow.push(pull.space_id, chatId, `ci:${repair.id}`, {
      branch: pull.branch,
      from: repair.head_sha,
      repo: repo.url.replace(/^https?:\/\//, '').replace(/\.git$/, ''),
    });
    if (done.state === 'pushed' && done.head) {
      await mark(work, repair, 'pushed', done.head);
      await keepPull(work, pull.space_id, repo, { ...taken(pull), headSha: done.head });
    } else if (done.state === 'held') {
      await mark(work, repair, 'held');
      await tellHeld(work, pull);
    } else if (done.state === 'refused') {
      await stop(work, pull, repair, done.reason ?? 'failed');
    }
  }
}

type FailureInput = { pullId: string; seen: string } & PullFailure;

/** GitHub에서 읽은 실패를 받아 세션에 맡기거나 멈춘다 */
export class TakeFailure extends Command<FailureInput> {
  readonly name = 'takeFailure';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): FailureInput {
    return this.fields(raw, (f) => ({
      pullId: f.uuid('pullId'),
      seen: f.text('seen', 40),
      open: f.boolean('open'),
      headSha: f.text('headSha', 40),
      pending: f.boolean('pending'),
      checks: f.nestedList('checks', 200).map(
        (c): FailedCheck => ({
          name: c.text('name', 200),
          output: c.optionalText('output', 6000) ?? '',
          code: c.boolean('code'),
          base: c.boolean('base'),
        }),
      ),
    }));
  }

  async run(work: Work, _actor: Actor, input: FailureInput): Promise<MergeReportedView> {
    const pull = await following(work, input.pullId);
    if (!pull?.followed_at || pull.head_sha !== input.seen) return new MergeReportedView(false);
    if (await liveRepair(work, pull.id)) return new MergeReportedView(false);
    if (!input.open) {
      await stop(work, pull, null, 'closed');
      return new MergeReportedView(true);
    }
    if (input.headSha !== pull.head_sha) {
      // 다른 곳에서 올린 커밋: 옛 실패는 버리고 새 커밋의 CI를 기다린다
      const repo = await repoOf(work, pull.space_id, pull.repo_id);
      await keepPull(work, pull.space_id, repo, { ...taken(pull), headSha: input.headSha });
      return new MergeReportedView(true);
    }
    if (input.pending || input.checks.length === 0) return new MergeReportedView(false);
    const done = await work.sql<PullRepairRow[]>`
      SELECT * FROM code_github.pull_repairs
      WHERE pull_id = ${pull.id} AND status = 'pushed' AND created_at >= ${pull.followed_at}
      ORDER BY id DESC`;
    const plan = FollowPolicy.plan(input.checks, done);
    if ('stop' in plan) {
      await stop(work, pull, null, plan.stop);
      return new MergeReportedView(true);
    }
    await work.insertRows(pullRepairs, {
      space_id: pull.space_id,
      pull_id: pull.id,
      head_sha: pull.head_sha,
      ...plan,
    });
    return new MergeReportedView(true);
  }
}

/** 고친 뒤 CI가 통과했다: 한 번 알린다 */
export class PassFollow extends Command<{ pullId: string }> {
  readonly name = 'passFollow';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): { pullId: string } {
    return this.fields(raw, (f) => ({ pullId: f.uuid('pullId') }));
  }

  async run(work: Work, _actor: Actor, input: { pullId: string }): Promise<MergeReportedView> {
    const pull = await following(work, input.pullId);
    if (pull?.ci !== 'success' || pull.follow_passed === pull.head_sha)
      return new MergeReportedView(false);
    await work.updateRows(pulls, { follow_passed: pull.head_sha }, { id: pull.id });
    await tellPassed(work, pull);
    return new MergeReportedView(true);
  }
}

type FollowInput = { id: string; follow: boolean; chatId: string };

/**
 * PATCH /api/p/code-github/pulls/:id { follow, chatId } (주인): 이어 고치기 켜기 · 끄기.
 * 켜면 세 번부터 다시 센다. 전에 연 PR은 지금 세션(chatId)에 묶고, 다른 세션이 연 PR이면 그 세션에서만 켠다
 */
export class FollowPull extends Command<FollowInput> {
  readonly name = 'followPull';
  readonly allow = Operation.OWNER;

  input(raw: unknown): FollowInput {
    return this.fields(raw, (f) => ({
      id: f.uuid('id'),
      follow: f.boolean('follow'),
      chatId: f.uuid('chatId'),
    }));
  }

  async run(work: Work, actor: Actor, input: FollowInput): Promise<PullView> {
    const space = actor.requireSpace();
    const [pull] = await work.sql<PullRow[]>`
      SELECT * FROM code_github.pulls WHERE id = ${input.id} AND space_id = ${space} FOR UPDATE`;
    if (!pull) throw new NotFound('없는 PR이에요');
    if (input.follow) await this.start(work, pull, input.chatId);
    else await this.end(work, pull);
    const now = (await work.row(pulls, { id: pull.id })) as PullRow;
    return new PullView(now, (await repoOf(work, space, pull.repo_id)).name);
  }

  private async start(work: Work, pull: PullRow, chatId: string): Promise<void> {
    if (pull.status !== 'open')
      throw new Conflict('열려 있지 않은 PR이에요').because('pull_closed');
    if (pull.task_id)
      throw new RuleViolation('코드 작업이 연 PR은 그 작업에서 고쳐요').because('code_task');
    if (pull.followed_at && !pull.follow_stop) return;
    const other = pull.chat_id !== null && pull.chat_id !== chatId;
    if (other && (await work.follow.ready(pull.space_id, pull.chat_id as string)))
      throw new Conflict('다른 세션에서 연 PR이에요. 그 세션에서 켜 주세요').because('other_chat');
    if (!(await work.follow.ready(pull.space_id, chatId)))
      throw new RuleViolation('컴퓨터의 폴더에서 일하는 세션에서만 켤 수 있어요').because(
        'chat_place',
      );
    await work.updateRows(
      pulls,
      { chat_id: chatId, followed_at: Rule.now, follow_stop: null },
      { id: pull.id },
    );
  }

  private async end(work: Work, pull: PullRow): Promise<void> {
    const repair = await liveRepair(work, pull.id);
    if (repair) {
      await mark(work, repair, 'stopped');
      await work.follow.drop(pull.space_id, `ci:${repair.id}`);
    }
    await work.updateRows(pulls, { followed_at: null, follow_stop: null }, { id: pull.id });
  }
}

/** PR마다 켠 뒤의 마지막 고치기 (콘솔) */
export async function lastRepairs(
  work: Work,
  rows: readonly PullRow[],
): Promise<Map<string, PullRepairRow>> {
  const ids = rows.filter((r) => r.followed_at !== null).map((r) => r.id);
  if (ids.length === 0) return new Map();
  const found = await work.sql<PullRepairRow[]>`
    SELECT DISTINCT ON (f.pull_id) f.* FROM code_github.pull_repairs f
    JOIN code_github.pulls p ON p.id = f.pull_id
    WHERE f.pull_id = ANY(${ids}::uuid[]) AND f.created_at >= p.followed_at
    ORDER BY f.pull_id, f.id DESC`;
  return new Map(found.map((f) => [f.pull_id, f]));
}

/** 켜져 있고 멈추지 않은 열린 PR (잠근다: 사람이 끄는 것과 겹치지 않게) */
async function following(work: Work, id: string): Promise<PullRow | null> {
  const [pull] = await work.sql<PullRow[]>`
    SELECT * FROM code_github.pulls
    WHERE id = ${id} AND status = 'open' AND followed_at IS NOT NULL AND follow_stop IS NULL
    FOR UPDATE`;
  return pull ?? null;
}

async function liveRepair(work: Work, pullId: string): Promise<PullRepairRow | null> {
  const [repair] = await work.sql<PullRepairRow[]>`
    SELECT * FROM code_github.pull_repairs
    WHERE pull_id = ${pullId} AND status = ANY(${LIVE}::text[])`;
  return repair ?? null;
}

async function mark(
  work: Work,
  repair: PullRepairRow,
  status: PullRepairRow['status'],
  pushed: string | null = null,
): Promise<void> {
  if (repair.status === status) return;
  await work.updateRows(
    pullRepairs,
    { status, pushed_sha: pushed, updated_at: Rule.now },
    { id: repair.id },
  );
}

/** 멈추고 알린다. 다시 켜기 전에는 아무것도 하지 않는다 */
async function stop(
  work: Work,
  pull: PullRow,
  repair: PullRepairRow | null,
  why: string,
): Promise<void> {
  if (repair) await mark(work, repair, 'stopped');
  await work.updateRows(pulls, { follow_stop: why }, { id: pull.id });
  await tellStopped(work, pull, why);
}

const taken = (pull: PullRow) => ({
  repo: '',
  number: pull.number,
  headSha: pull.head_sha,
  branch: pull.branch,
  title: pull.title,
});
