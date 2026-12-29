import {
  type Actor,
  Command,
  Conflict,
  NotFound,
  Operation,
  Rule,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { repoOf } from './code-task';
import { giveUp, isOn, liveRepair, requestOf, sidesOf } from './repairs';
import { pulls } from './schema';
import type { PullRepairKind, PullRow } from './tables';
import { PullView } from './views';

type FollowInput = {
  id: string;
  follow: boolean | null;
  followReviews: boolean | null;
  chatId: string;
};

/**
 * PATCH /api/p/code-github/pulls/:id { follow?, followReviews?, chatId } (주인): CI(O6a) · 리뷰(O6b) 이어 고치기 켜기 · 끄기.
 * 켜면 횟수를 처음부터 다시 센다. 전에 연 PR은 지금 세션(chatId)에 묶고, 다른 세션이 연 PR이면 그 세션에서만 켠다
 */
export class FollowPull extends Command<FollowInput> {
  readonly name: string = 'followPull';
  readonly allow: string = Operation.OWNER;

  input(raw: unknown): FollowInput {
    const given = (raw ?? {}) as { follow?: unknown; followReviews?: unknown };
    return this.fields(raw, (f) => {
      const [follow, followReviews] = (['follow', 'followReviews'] as const).map((name) =>
        given[name] === undefined ? null : f.boolean(name),
      ) as [boolean | null, boolean | null];
      if (follow === null && followReviews === null) f.reject('follow', '켜거나 끌 것이 없어요');
      return { id: f.uuid('id'), follow, followReviews, chatId: f.uuid('chatId') };
    });
  }

  async run(work: Work, actor: Actor, input: FollowInput): Promise<PullView> {
    const space = actor.requireSpace();
    const [pull] = await work.sql<PullRow[]>`
      SELECT * FROM code_github.pulls WHERE id = ${input.id} AND space_id = ${space} FOR UPDATE`;
    if (!pull) throw new NotFound('없는 PR이에요');
    const wants = { ci: input.follow, review: input.followReviews };
    for (const [kind, on] of Object.entries(wants) as [PullRepairKind, boolean | null][]) {
      if (on) await this.start(work, pull, kind, input.chatId);
      else if (on === false) await this.end(work, pull, kind);
    }
    const now = (await work.row(pulls, { id: pull.id })) as PullRow;
    const last = await sidesOf(work, [now]);
    return new PullView(now, (await repoOf(work, space, pull.repo_id)).name, last.get(now.id));
  }

  private async start(
    work: Work,
    pull: PullRow,
    kind: PullRepairKind,
    chatId: string,
  ): Promise<void> {
    if (pull.status !== 'open')
      throw new Conflict('열려 있지 않은 PR이에요').because('pull_closed');
    if (pull.task_id)
      throw new RuleViolation('코드 작업이 연 PR은 그 작업에서 고쳐요').because('code_task');
    if (isOn(pull, kind)) return;
    const other = pull.chat_id !== null && pull.chat_id !== chatId;
    if (other && (await work.follow.ready(pull.space_id, pull.chat_id as string)))
      throw new Conflict('다른 세션에서 연 PR이에요. 그 세션에서 켜 주세요').because('other_chat');
    if (!(await work.follow.ready(pull.space_id, chatId)))
      throw new RuleViolation('컴퓨터의 폴더에서 일하는 세션에서만 켤 수 있어요').because(
        'chat_place',
      );
    await work.updateRows(
      pulls,
      kind === 'ci'
        ? { chat_id: chatId, followed_at: Rule.now, follow_stop: null }
        : {
            chat_id: chatId,
            review_followed_at: Rule.now,
            review_stop: null,
            review_read_at: null,
          },
      { id: pull.id },
    );
  }

  private async end(work: Work, pull: PullRow, kind: PullRepairKind): Promise<void> {
    const repair = await liveRepair(work, pull.id);
    if (repair?.kind === kind) {
      await giveUp(work, repair);
      await work.follow.drop(pull.space_id, requestOf(repair));
    }
    await work.updateRows(
      pulls,
      kind === 'ci'
        ? { followed_at: null, follow_stop: null }
        : { review_followed_at: null, review_stop: null },
      { id: pull.id },
    );
  }
}
