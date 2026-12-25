import {
  Actor,
  Command,
  Conflict,
  NotFound,
  Operation,
  Read,
  Rule,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { repoOf } from './code-task';
import { tellAnswered } from './follow-notes';
import type { Opinion, PullOpinions } from './forge-opinion.gateway';
import { keepPull, taken } from './outside-pulls';
import { isOn, liveRepair, openPull, stop } from './repairs';
import { ReviewPolicy } from './review.policy';
import { RepliesView, ReviewAnsweredView, ReviewItemsView } from './review-views';
import { pullRepairs, pulls, reviewItems } from './schema';
import {
  type PullRepairRow,
  type PullRow,
  REVIEW_ITEM_KIND,
  REVIEW_ITEM_RESULT,
  type ReviewItemKind,
  type ReviewItemResult,
  type ReviewItemRow,
} from './tables';
import { MergeReportedView } from './views';

// 리뷰 의견 이어 고치기 (O6b 2026-12-24, docs/허브.md 5x): 읽은 의견을 review_items에 남기고(takeOpinions), 조용해지면 모아서
// 고치기 하나를 연다(startReview). 회차 넣기와 올리기는 CI와 같은 stepFollow가 한다. Moda는 code_review_answer로 의견마다
// 결과와 답글 초안을 남기고, 답글은 사람이 눌러야(replyReviews) 반복 작업이 GitHub에 올린다

type OpinionsInput = { pullId: string; seen: string } & PullOpinions;

/** GitHub에서 읽은 의견을 받는다 (서버 자신) */
export class TakeOpinions extends Command<OpinionsInput> {
  readonly name = 'takeOpinions';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): OpinionsInput {
    return this.fields(raw, (f) => ({
      pullId: f.uuid('pullId'),
      seen: f.text('seen', 40),
      open: f.boolean('open'),
      headSha: f.text('headSha', 40),
      opinions: f.nestedList('opinions', 300).map(
        (o): Opinion => ({
          threadId: o.text('threadId', 200),
          kind: kindOf(o.text('kind', 10)),
          path: o.optionalText('path', 500) ?? '',
          line: o.optionalInteger('line', 1, 2_147_483_647),
          url: o.optionalText('url', 500) ?? '',
          resolved: o.boolean('resolved'),
          wanted: o.boolean('wanted'),
          words: o.nestedList('words', 30).map((w) => ({
            id: w.text('id', 200),
            author: w.text('author', 100),
            body: w.optionalText('body', 4000) ?? '',
            at: w.text('at', 40),
            trusted: w.boolean('trusted'),
          })),
        }),
      ),
    }));
  }

  async run(work: Work, _actor: Actor, input: OpinionsInput): Promise<MergeReportedView> {
    const pull = await openPull(work, input.pullId, 'review');
    if (!pull) return new MergeReportedView(false);
    if (!input.open) {
      await stop(work, pull, 'review', await liveOf(work, pull), 'closed');
      return new MergeReportedView(true);
    }
    // 읽는 사이 새 커밋을 적었으면 다음 차례에 다시 읽는다
    if (input.seen !== pull.head_sha) return new MergeReportedView(false);
    // 사람이 다른 곳에서 올린 커밋: 고치기는 PR의 지금 커밋에서 시작한다
    // (맡기기만 하고 아직 시작하지 않은 고치기는 stepFollow가 새 커밋으로 옮긴다)
    const live = await liveRepair(work, pull.id);
    if (input.headSha !== pull.head_sha && (!live || live.status === 'asked'))
      await keepPull(work, pull.space_id, await repoOf(work, pull.space_id, pull.repo_id), {
        ...taken(pull),
        headSha: input.headSha,
      });
    await work.updateRows(pulls, { review_read_at: Rule.now }, { id: pull.id });
    const rows = await work.rows(reviewItems, { pull_id: pull.id });
    const known = new Map(rows.map((r) => [r.thread_id, r]));
    // 우리가 올린 답글은 새 의견이 아니다. 올렸지만 아직 적지 못한 것은 글로 알아본다
    const posted = new Set(rows.map((r) => r.posted_id));
    const sending = new Set(rows.filter((r) => r.reply_status === 'asked').map((r) => r.reply));
    for (const seen of input.opinions) {
      const row = known.get(seen.threadId);
      if (row) {
        const change = ReviewPolicy.again(row, seen);
        if (change)
          await work.updateRows(
            reviewItems,
            { ...change, line: seen.line, updated_at: Rule.now },
            { id: row.id },
          );
        continue;
      }
      const mine = posted.has(seen.threadId) || sending.has(seen.words[0]?.body ?? '');
      const made = mine ? null : ReviewPolicy.first(seen);
      if (made)
        await work.insertRows(reviewItems, {
          space_id: pull.space_id,
          pull_id: pull.id,
          thread_id: seen.threadId,
          kind: seen.kind,
          path: seen.path,
          line: seen.line,
          url: seen.url,
          ...made,
        } as Parameters<typeof work.insertRows<typeof reviewItems>>[1]);
    }
    return new MergeReportedView(true);
  }
}

/** 의견을 읽지 못한다 (권한 없음 · 지워진 PR): 켜 둔 채 조용히 있지 않고 멈추고 알린다 (서버 자신) */
export class BlindReview extends Command<{ pullId: string }> {
  readonly name = 'blindReview';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): { pullId: string } {
    return this.fields(raw, (f) => ({ pullId: f.uuid('pullId') }));
  }

  async run(work: Work, _actor: Actor, input: { pullId: string }): Promise<MergeReportedView> {
    const pull = await openPull(work, input.pullId, 'review');
    if (!pull) return new MergeReportedView(false);
    await stop(work, pull, 'review', await liveOf(work, pull), 'unreadable');
    return new MergeReportedView(true);
  }
}

/** 조용해진 의견을 모아 고치기 하나를 연다 (서버 자신) */
export class StartReview extends Command<{ pullId: string }> {
  readonly name = 'startReview';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): { pullId: string } {
    return this.fields(raw, (f) => ({ pullId: f.uuid('pullId') }));
  }

  async run(work: Work, _actor: Actor, input: { pullId: string }): Promise<MergeReportedView> {
    const pull = await openPull(work, input.pullId, 'review');
    if (!pull?.review_followed_at || (await liveRepair(work, pull.id)))
      return new MergeReportedView(false);
    const rows = await work.sql<ReviewItemRow[]>`
      SELECT * FROM code_github.review_items
      WHERE pull_id = ${pull.id} AND status = 'waiting' ORDER BY id`;
    // CI가 떨어졌으면 그것부터 고친다
    if (isOn(pull, 'ci') && pull.ci === 'failure') return new MergeReportedView(false);
    // 아직 말하는 중이면 모두 기다린다. 사람이 골라 맡긴 것만 있으면 바로
    if (rows.length === 0 || rows.some((r) => (r.quiet_until?.getTime() ?? 0) > Date.now()))
      return new MergeReportedView(false);
    const [done] = await work.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM code_github.pull_repairs
      WHERE pull_id = ${pull.id} AND kind = 'review' AND status IN ('pushed', 'answered')
        AND created_at >= ${pull.review_followed_at}`;
    const attempt = (done?.n ?? 0) + 1;
    if (attempt > ReviewPolicy.MAX) {
      await stop(work, pull, 'review', null, 'review_limit');
      return new MergeReportedView(true);
    }
    await work.insertRows(pullRepairs, {
      space_id: pull.space_id,
      pull_id: pull.id,
      kind: 'review',
      attempt,
      head_sha: pull.head_sha,
      checks: [],
    });
    const { id } = (await liveRepair(work, pull.id)) as PullRepairRow;
    for (const { row } of ReviewPolicy.batch(
      rows.map((row) => ({ row, talk: ReviewPolicy.talk(wordsOf(row)) })),
    ))
      await work.updateRows(
        reviewItems,
        { status: 'asked', repair_id: id, updated_at: Rule.now },
        { id: row.id },
      );
    return new MergeReportedView(true);
  }
}

/** 고치기 하나에 맡긴 의견 (stepFollow가 회차에 싣는다) */
export async function opinionsOf(work: Work, repair: PullRepairRow) {
  const rows = await askedIn(work, repair.id);
  return rows.map((r) => ({
    id: r.id,
    at: r.path ? `${r.path}${r.line ? `:${r.line}` : ''}` : '',
    talk: ReviewPolicy.talk(wordsOf(r)),
  }));
}

/** 올린 뒤: 맡긴 의견을 마치고, 답글 초안이 있으면 사람에게 알린다 */
export async function settleReview(
  work: Work,
  pull: PullRow,
  repair: PullRepairRow,
): Promise<void> {
  const rows = await askedIn(work, repair.id);
  await work.updateRows(
    reviewItems,
    { status: 'answered', updated_at: Rule.now },
    { repair_id: repair.id, status: 'asked' },
  );
  await tellAnswered(work, pull, rows.length);
}

/** 고칠 것 없이 답만 남긴 회차인가: 모든 의견에 답했고 고쳤다고 한 것이 없다 */
export async function onlyAnswers(work: Work, repair: PullRepairRow): Promise<boolean> {
  const rows = await askedIn(work, repair.id);
  return rows.length > 0 && rows.every((r) => r.result !== null && r.result !== 'fixed');
}

type AnswerInput = { items: { id: string; result: ReviewItemResult; reply: string }[] };

/** MCP code_review_answer (작업 토큰): 이 회차에 맡긴 의견마다 결과와 답글 초안. 다시 부르면 고친다 */
export class AnswerReview extends Command<AnswerInput> {
  readonly name = 'answerReview';
  readonly allow = Actor.AGENT;

  input(raw: unknown): AnswerInput {
    return this.fields(raw, (f) => ({
      items: f.nestedList('items', ReviewPolicy.ITEMS).map((i) => ({
        id: i.uuid('id'),
        result: resultOf(i.text('result', 10)),
        reply: i.text('reply', 2000).trim(),
      })),
    }));
  }

  async run(work: Work, actor: Actor, input: AnswerInput): Promise<ReviewAnsweredView> {
    const taskId = actor.runTask();
    const repair = taskId
      ? await work.row(pullRepairs, {
          task_id: taskId,
          space_id: actor.requireSpace(),
          kind: 'review',
          status: 'fixing',
        })
      : null;
    if (!repair)
      throw new RuleViolation('리뷰 의견을 맡은 회차에서만 불러요').because('review_turn');
    const asked = new Set((await askedIn(work, repair.id)).map((r) => r.id));
    const strange = input.items.find((i) => !asked.has(i.id));
    if (strange)
      throw new RuleViolation(`이 회차에 맡긴 의견이 아니에요: ${strange.id}`).because(
        'review_item',
      );
    for (const { id, result, reply } of input.items)
      await work.updateRows(reviewItems, { result, reply, updated_at: Rule.now }, { id });
    const left = (await askedIn(work, repair.id)).filter((r) => r.result === null);
    return new ReviewAnsweredView(left.map((r) => r.id));
  }
}

const wordsOf = (row: ReviewItemRow) =>
  row.comments as { id: string; author: string; body: string }[];

const askedIn = (work: Work, repairId: string): Promise<ReviewItemRow[]> =>
  work.rows(reviewItems, { repair_id: repairId, status: 'asked' }, { order: ['id'] });

/** 리뷰로 고치는 중인 것 (CI를 고치는 중이면 그것은 건드리지 않는다) */
async function liveOf(work: Work, pull: PullRow): Promise<PullRepairRow | null> {
  const repair = await liveRepair(work, pull.id);
  return repair?.kind === 'review' ? repair : null;
}

function kindOf(value: string): ReviewItemKind {
  const found = REVIEW_ITEM_KIND.find((k) => k === value);
  if (!found) throw new RuleViolation(`모르는 의견 종류예요: ${value}`);
  return found;
}

function resultOf(value: string): ReviewItemResult {
  const found = REVIEW_ITEM_RESULT.find((r) => r === value);
  if (!found) throw new RuleViolation('result는 fixed · declined · question 중 하나예요');
  return found;
}
