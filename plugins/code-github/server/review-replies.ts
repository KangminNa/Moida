import {
  type Actor,
  Command,
  Conflict,
  NotFound,
  Operation,
  Read,
  Rule,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { ReviewQueueView } from './follow-views';
import { isOn, openPull } from './repairs';
import { ReviewPolicy, type ReviewWord } from './review.policy';
import { RepliesView, ReviewItemsView } from './review-views';
import { pulls, reviewItems } from './schema';
import type { ReviewItemRow } from './tables';
import { MergeReportedView } from './views';

// 리뷰 의견의 목록과 답글 (O6b, docs/허브.md 5x). 사람이 누른 것은 남기기만 하고, 반복 작업 ReviewJob이 트랜잭션 밖에서 GitHub에 올린다

type ReviewDue = {
  id: string;
  space_id: string;
  number: number;
  head_sha: string;
  url: string;
  read: boolean;
  reply: boolean;
};

/** 의견을 읽거나 답글을 올릴 PR (서버 자신). 읽은 지 오래된 것부터 */
export class ClaimReviews extends Read<Record<string, never>> {
  readonly name = 'claimReviews';
  readonly allow = Operation.SYSTEM;

  input(): Record<string, never> {
    return {};
  }

  async run(work: Work): Promise<ReviewQueueView> {
    return new ReviewQueueView(
      await work.sql<ReviewDue[]>`
        SELECT * FROM (
          SELECT p.id, p.space_id, p.number, p.head_sha, r.url, p.review_read_at,
            (p.status = 'open' AND p.review_followed_at IS NOT NULL
              AND p.review_stop IS NULL) AS read,
            EXISTS (SELECT 1 FROM code_github.review_items i
              WHERE i.pull_id = p.id AND i.reply_status = 'asked') AS reply
          FROM code_github.pulls p JOIN code_github.repos r ON r.id = p.repo_id
        ) due WHERE read OR reply
        ORDER BY reply DESC, review_read_at NULLS FIRST LIMIT 30`,
    );
  }
}

/** GET /api/p/code-github/pulls/:id/review-items: 이 PR에서 본 의견 (주인) */
export class ListReviewItems extends Read<{ id: string }> {
  readonly name = 'reviewItems';
  readonly allow = Operation.OWNER;

  input(raw: unknown): { id: string } {
    return this.fields(raw, (f) => ({ id: f.uuid('id') }));
  }

  async run(work: Work, actor: Actor, input: { id: string }): Promise<ReviewItemsView> {
    if (!(await work.exists(pulls, { id: input.id, space_id: actor.requireSpace() })))
      throw new NotFound('없는 PR이에요');
    return itemsOf(work, input.id);
  }
}

/** POST …/pulls/:id/review-items/take { ids } (주인): 저절로 맡기지 않은 의견을 골라 맡긴다 */
export class PickReviewItems extends Command<{ id: string; ids: readonly string[] }> {
  readonly name = 'pickReviewItems';
  readonly allow = Operation.OWNER;

  input(raw: unknown): { id: string; ids: readonly string[] } {
    return this.fields(raw, (f) => ({
      id: f.uuid('id'),
      ids: f.optionalTextList('ids', 100, 36) ?? [],
    }));
  }

  async run(
    work: Work,
    actor: Actor,
    input: { id: string; ids: readonly string[] },
  ): Promise<ReviewItemsView> {
    const pull = await openPull(work, input.id);
    if (!pull || pull.space_id !== actor.requireSpace()) throw new NotFound('열린 PR이 아니에요');
    if (!isOn(pull, 'review'))
      throw new Conflict('리뷰 이어 고치기를 먼저 켜 주세요').because('review_off');
    for (const id of input.ids) {
      const item = await work.row(reviewItems, { id, pull_id: pull.id, status: 'listed' });
      if (!item) continue;
      const comments = ReviewPolicy.pick(item.comments as ReviewWord[]);
      await work.updateRows(
        reviewItems,
        { status: 'waiting', comments, quiet_until: Rule.now, updated_at: Rule.now },
        { id, status: 'listed' },
      );
    }
    return itemsOf(work, pull.id);
  }
}

type ReplyInput = { id: string; items: { id: string; body: string }[] };

/** POST …/pulls/:id/review-items/reply { items: [{ id, body }] } (주인): 사람이 본 답글을 GitHub에 남긴다 */
export class ReplyReviews extends Command<ReplyInput> {
  readonly name = 'replyReviews';
  readonly allow = Operation.OWNER;

  input(raw: unknown): ReplyInput {
    return this.fields(raw, (f) => ({
      id: f.uuid('id'),
      items: f.nestedList('items', 100).map((i) => ({
        id: i.uuid('id'),
        body: i.text('body', 10_000).trim(),
      })),
    }));
  }

  async run(work: Work, actor: Actor, input: ReplyInput): Promise<ReviewItemsView> {
    const space = actor.requireSpace();
    for (const { id, body } of input.items) {
      if (body === '') throw new RuleViolation('빈 답글이 있어요').because('empty_reply');
      const [row] = await work.sql<ReviewItemRow[]>`
        SELECT * FROM code_github.review_items
        WHERE id = ${id} AND pull_id = ${input.id} AND space_id = ${space} FOR UPDATE`;
      if (!row) throw new NotFound('없는 의견이에요');
      if (row.status !== 'answered' || (row.reply_status ?? 'failed') !== 'failed')
        throw new Conflict('그사이 바뀐 의견이에요. 다시 확인해 주세요').because('review_moved');
      await work.updateRows(
        reviewItems,
        {
          reply: body,
          reply_status: 'asked',
          reply_asked_at: Rule.now,
          reply_error: null,
          updated_at: Rule.now,
        },
        { id },
      );
    }
    return itemsOf(work, input.id);
  }
}

/** 올릴 답글 (서버 자신) */
export class ClaimReplies extends Read<{ pullId: string }> {
  readonly name = 'claimReplies';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): { pullId: string } {
    return this.fields(raw, (f) => ({ pullId: f.uuid('pullId') }));
  }

  async run(work: Work, _actor: Actor, input: { pullId: string }): Promise<RepliesView> {
    return new RepliesView(
      await work.rows(
        reviewItems,
        { pull_id: input.pullId, reply_status: 'asked' },
        { order: ['id'] },
      ),
    );
  }
}

type KeepReplyInput = { id: string; postedId: string | null; error: string | null };

/** 답글을 올린 결과 (서버 자신) */
export class KeepReply extends Command<KeepReplyInput> {
  readonly name = 'keepReply';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): KeepReplyInput {
    return this.fields(raw, (f) => ({
      id: f.uuid('id'),
      postedId: f.optionalText('postedId', 200),
      error: f.optionalText('error', 300),
    }));
  }

  async run(work: Work, _actor: Actor, input: KeepReplyInput): Promise<MergeReportedView> {
    const { id, postedId, error } = input;
    await work.updateRows(
      reviewItems,
      {
        reply_status: postedId ? 'sent' : 'failed',
        posted_id: postedId,
        reply_error: error,
        updated_at: Rule.now,
      },
      { id, reply_status: 'asked' },
    );
    return new MergeReportedView(true);
  }
}

async function itemsOf(work: Work, pullId: string): Promise<ReviewItemsView> {
  return new ReviewItemsView(
    await work.rows(reviewItems, { pull_id: pullId }, { order: ['id desc'] }),
  );
}
