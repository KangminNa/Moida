import {
  type Actor,
  Command,
  type FollowAsk,
  type FollowPush,
  Operation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { repoOf } from './code-task';
import { FollowPolicy } from './follow.policy';
import { tellHeld, tellPassed } from './follow-notes';
import { FollowQueueView } from './follow-views';
import type { FailedCheck, PullFailure } from './forge-check.gateway';
import { keepPull, taken } from './outside-pulls';
import { endPlan, livePlan } from './plan-rows';
import { isOn, LIVE, liveRepair, mark, openPull, requestOf, stop } from './repairs';
import { onlyAnswers, opinionsOf, settleReview } from './review';
import { ReviewPolicy } from './review.policy';
import { pullRepairs, pulls } from './schema';
import type { PullRepairRow, PullRow } from './tables';
import { MergeReportedView } from './views';

// CI 실패 이어 고치기 (O6a 2026-12-23, docs/허브.md 5w): PR을 연 세션에 떨어진 검사를 넣고, Moda가 고친 커밋을 앱이 그 PR에 올린다.
// 반복 작업 FollowJob이 30초마다 claimFollows로 할 일을 받아 stepFollow · takeFailure · passFollow를 부른다.
// GitHub는 반복 작업이 트랜잭션 밖에서 부른다. 세션 · 컴퓨터는 work.follow(플러그인 API 0.41)로만 닿는다.
// 세션에 넣고 올리는 걸음(stepFollow)은 리뷰 의견(O6b, review.ts)과 함께 쓴다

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
            WHEN p.followed_at IS NULL OR p.follow_stop IS NOT NULL THEN NULL
            WHEN p.ci = 'failure' THEN 'read'
            WHEN p.ci = 'success' AND p.follow_passed IS DISTINCT FROM p.head_sha
              AND EXISTS (SELECT 1 FROM code_github.pull_repairs f
                WHERE f.pull_id = p.id AND f.kind = 'ci' AND f.status = 'pushed'
                  AND f.created_at >= p.followed_at)
              THEN 'pass'
          END AS next
        FROM code_github.pulls p JOIN code_github.repos r ON r.id = p.repo_id
        WHERE p.status = 'open' AND coalesce(p.followed_at, p.review_followed_at) IS NOT NULL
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
    const pull = await openPull(work, input.pullId);
    const repair = pull && (await liveRepair(work, pull.id));
    if (!pull?.chat_id || !repair || !isOn(pull, repair.kind)) return new MergeReportedView(false);
    if (pull.head_sha !== repair.head_sha && ['asked', 'held'].includes(repair.status)) {
      await this.moved(work, pull, repair);
      return new MergeReportedView(true);
    }
    if (repair.status === 'held') return new MergeReportedView(false);
    if (repair.status !== 'pushing') {
      const { state, taskId } = await work.follow.turn(
        pull.space_id,
        pull.chat_id,
        requestOf(repair),
        await this.askOf(work, pull, repair),
      );
      if (state === 'busy') return new MergeReportedView(false);
      if (state === 'failed' || state === 'gone') {
        await stop(work, pull, repair.kind, repair, state === 'gone' ? 'gone' : 'turn_failed');
        return new MergeReportedView(true);
      }
      await mark(
        work,
        repair,
        state === 'done' ? 'pushing' : 'fixing',
        repair.task_id === taskId ? {} : { task_id: taskId },
      );
      if (state === 'working') return new MergeReportedView(true);
      if (repair.kind === 'review' && (await onlyAnswers(work, repair))) {
        // 고친 것이 없으니 올릴 것도 없다
        await mark(work, repair, 'answered');
        await settleReview(work, pull, repair);
        return new MergeReportedView(true);
      }
    }
    await this.push(work, pull, pull.chat_id, repair);
    return new MergeReportedView(true);
  }

  /** 그사이 PR에 다른 커밋이 올라왔다 */
  private async moved(work: Work, pull: PullRow, repair: PullRepairRow): Promise<void> {
    if (repair.status === 'held') {
      // 사람이 보고 올렸다
      await mark(work, repair, 'pushed', { pushed_sha: pull.head_sha });
      if (repair.kind === 'review') await settleReview(work, pull, repair);
    } else if (repair.kind === 'review') {
      // 의견은 새 커밋에도 남는다
      await mark(work, repair, 'asked', { head_sha: pull.head_sha });
    } else await mark(work, repair, 'stopped'); // 옛 커밋의 실패다
  }

  private async askOf(work: Work, pull: PullRow, repair: PullRepairRow): Promise<FollowAsk> {
    const { branch } = pull;
    const { attempt } = repair;
    if (repair.kind === 'review') {
      const opinions = await opinionsOf(work, repair);
      return { kind: 'review', branch, attempt, max: ReviewPolicy.MAX, opinions };
    }
    const checks = repair.checks as { name: string; output: string }[];
    return { kind: 'ci', branch, attempt, max: FollowPolicy.MAX, checks };
  }

  private async push(
    work: Work,
    pull: PullRow,
    chatId: string,
    repair: PullRepairRow,
  ): Promise<void> {
    const repo = await repoOf(work, pull.space_id, pull.repo_id);
    const done: FollowPush = await work.follow.push(pull.space_id, chatId, requestOf(repair), {
      branch: pull.branch,
      from: repair.head_sha,
      repo: repo.url.replace(/^https?:\/\//, '').replace(/\.git$/, ''),
    });
    if (done.state === 'pushed' && done.head) {
      await mark(work, repair, 'pushed', { pushed_sha: done.head });
      if (repair.kind === 'review') await settleReview(work, pull, repair);
      await keepPull(work, pull.space_id, repo, { ...taken(pull), headSha: done.head });
    } else if (done.state === 'held') {
      const why = done.reason ?? 'needs_person';
      await mark(work, repair, 'held', { reason: why });
      // 바뀐 테스트 · CI 설정이나 끼어 있는 커밋은 예약한 사람이 보지 않았다 (O6c)
      await tellHeld(work, pull, why, await endPlan(work, pull.id, 'held'));
    } else if (done.state === 'refused') {
      await stop(work, pull, repair.kind, repair, done.reason ?? 'failed');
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
    const pull = await openPull(work, input.pullId, 'ci');
    if (!pull?.followed_at || pull.head_sha !== input.seen) return new MergeReportedView(false);
    if (await liveRepair(work, pull.id)) return new MergeReportedView(false);
    if (!input.open) {
      await stop(work, pull, 'ci', null, 'closed');
      return new MergeReportedView(true);
    }
    if (input.headSha !== pull.head_sha) {
      // 다른 곳에서 올린 커밋: 옛 실패는 버리고 새 커밋의 CI를 기다린다
      const repo = await repoOf(work, pull.space_id, pull.repo_id);
      await keepPull(work, pull.space_id, repo, { ...taken(pull), headSha: input.headSha });
      return new MergeReportedView(true);
    }
    if (input.pending || input.checks.length === 0) return new MergeReportedView(false);
    // 리뷰 의견으로 새 커밋이 올라갔으면 세 번을 다시 센다
    const done = await work.sql<PullRepairRow[]>`
      SELECT * FROM code_github.pull_repairs f
      WHERE pull_id = ${pull.id} AND kind = 'ci' AND status = 'pushed'
        AND created_at >= ${pull.followed_at}
        AND NOT EXISTS (SELECT 1 FROM code_github.pull_repairs r
          WHERE r.pull_id = f.pull_id AND r.kind = 'review' AND r.status = 'pushed' AND r.id > f.id)
      ORDER BY id DESC`;
    const plan = FollowPolicy.plan(input.checks, done);
    if ('stop' in plan) {
      await stop(work, pull, 'ci', null, plan.stop);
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
    const pull = await openPull(work, input.pullId, 'ci');
    if (pull?.ci !== 'success' || pull.follow_passed === pull.head_sha)
      return new MergeReportedView(false);
    await work.updateRows(pulls, { follow_passed: pull.head_sha }, { id: pull.id });
    if (!(await livePlan(work, pull.id))) await tellPassed(work, pull);
    return new MergeReportedView(true);
  }
}
