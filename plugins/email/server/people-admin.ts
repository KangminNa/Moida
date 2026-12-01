import {
  type Actor,
  Command,
  DomainEvent,
  Operation,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { peopleOf, personOf } from './people';
import { type PersonRow, PersonView, personId } from './people-views';
import { notifyMembers, notifyNotes, subscribers } from './schema';
import type { SubscriberAsked } from './tables';
import { DoneView } from './views';

// 구독자 탭의 관리 동작 (2026-12-01, 원칙 7 · 8 그대로): 받는 것 끄기는 바로, 켜기는 그 사람의 동의가 있어야 한다.
//   켜기: asked에 적고 일꾼(claimMail)이 그 사람에게 확인 메일(받는 것 바꾸기 링크)을 보낸다. 그 사람이 화면에서 고르면 켜진다.
//     같은 사람에게 확인 메일은 하루 한 번 (그 사이의 켜기는 asked에만 더하고, 화면이 지금 asked를 보여 준다)
//   회원 알림은 회원이 앱의 내 정보에서만 켠다 (관리자는 끄기만)
//   삭제: 방문자 구독자는 줄 · 주소를 지운다. 회원은 지우지 않고 그 앱의 메일 받기를 모두 끈다 (코어가 회원의 동의도 끈다)

/** 확인 메일을 다시 보내기까지 */
const ASK_AGAIN_MS = 24 * 60 * 60_000;

/** 그 받는 것으로 아직 보내지 않은 메일을 대기열에서 뺀다 (post 새 글 소식 · app 앱 소식) */
export async function dropQueued(work: Work, rowId: string, kind: 'post' | 'app'): Promise<void> {
  await work.sql`
    DELETE FROM email.deliveries d USING email.sends s
    WHERE d.send_id = s.id AND d.subscriber_id = ${rowId} AND d.status = 'queued' AND s.kind = ${kind}`;
}

/** 회원 알림 끄기: 줄 · 보내지 않은 알림을 지우고 코어가 회원의 받기를 끄게 알린다 */
async function notifyOff(work: Work, p: PersonRow, appId: string): Promise<void> {
  const found = p.member_id ? await work.row(notifyMembers, { member_id: p.member_id }) : null;
  if (!found) return;
  await work.deleteRows(notifyNotes, { member_id: found.member_id, status: 'queued' });
  await work.deleteRows(notifyMembers, { member_id: found.member_id });
  work.record(
    new DomainEvent('plugin.email.notify_off', 1, found.space_id, {
      appId,
      memberId: found.member_id,
    }),
  );
}

type SetInput = {
  app: string;
  id: string;
  posts: boolean | null;
  news: boolean | null;
  notify: boolean | null;
};

function optionalBoolean(raw: unknown, name: string): boolean | null {
  const value = (raw as Record<string, unknown> | null)?.[name];
  return typeof value === 'boolean' ? value : null;
}

/**
 * POST /api/p/email/apps/:app/people/:id { posts?, news?, notify? } (관리자): 받는 것 바꾸기.
 * false는 바로 끈다. true는 그 사람에게 확인 메일을 보내고(asked) 그 사람이 골라야 켜진다. notify true는 받지 않는다
 */
export class PersonSet extends Command<SetInput> {
  readonly name = 'personSet';
  readonly allow = Operation.OWNER;

  input(raw: unknown): SetInput {
    return this.fields(raw, (f) => ({
      app: f.uuid('app'),
      id: f.uuid('id'),
      posts: optionalBoolean(raw, 'posts'),
      news: optionalBoolean(raw, 'news'),
      notify: optionalBoolean(raw, 'notify'),
    }));
  }

  async run(work: Work, actor: Actor, input: SetInput): Promise<PersonView> {
    actor.requireSpace();
    const p = await personOf(work, input.app, input.id);
    if (input.notify === true)
      throw new RuleViolation('회원 알림 메일은 회원이 앱의 내 정보에서 켜요');
    if (input.notify === false) await notifyOff(work, p, input.app);
    const wants: [SubscriberAsked, boolean | null, 'post' | 'app'][] = [
      ['posts', input.posts, 'post'],
      ['news', input.news, 'app'],
    ];
    if (wants.some(([, on]) => on !== null)) await this.flags(work, p, wants);
    // 회원 알림만 받던 회원은 끄면 목록에서 빠진다: 끈 모양 그대로 돌려준다
    const after = (await peopleOf(work, input.app)).find((x) => personId(x) === input.id);
    return new PersonView(after ?? { ...p, notify: false });
  }

  private async flags(
    work: Work,
    p: PersonRow,
    wants: readonly [SubscriberAsked, boolean | null, 'post' | 'app'][],
  ): Promise<void> {
    if (!p.row_id)
      throw new RuleViolation(
        '회원 알림만 받는 회원이에요. 앱 소식은 회원이 앱의 내 정보에서 켜요',
      );
    const row = await work.row(subscribers, { id: p.row_id });
    if (!row) return;
    if (row.status !== 'active')
      throw new RuleViolation('구독 확인 전이에요. 확인 메일의 링크를 누르면 바꿀 수 있어요');
    let asked = [...row.asked];
    const off: Partial<Record<'gets_posts' | 'gets_news', boolean>> = {};
    for (const [what, on, kind] of wants) {
      if (on === null) continue;
      const now = what === 'posts' ? row.gets_posts : row.gets_news;
      if (on === false) {
        off[what === 'posts' ? 'gets_posts' : 'gets_news'] = false;
        asked = asked.filter((a) => a !== what);
        if (now) await dropQueued(work, row.id, kind);
      } else if (!now && !asked.includes(what)) asked.push(what);
    }
    const added = asked.some((a) => !row.asked.includes(a));
    const stale = row.ask_sent_at === null || Date.now() - row.ask_sent_at.getTime() > ASK_AGAIN_MS;
    await work.updateRows(
      subscribers,
      {
        ...off,
        asked,
        ...(added && stale ? { ask_sent_at: null } : {}),
      },
      { id: row.id },
    );
  }
}

type DropInput = { app: string; id: string };

/**
 * POST /api/p/email/apps/:app/people/:id/remove (관리자): 방문자 구독자는 줄 · 주소를 지운다.
 * 회원은 그 앱의 메일 받기(앱 소식 · 새 글 소식 · 회원 알림)를 모두 끄고, 코어가 회원의 동의도 끈다 (회원은 지우지 않는다)
 */
export class PersonDrop extends Command<DropInput> {
  readonly name = 'personDrop';
  readonly allow = Operation.OWNER;

  input(raw: unknown): DropInput {
    return this.fields(raw, (f) => ({ app: f.uuid('app'), id: f.uuid('id') }));
  }

  async run(work: Work, actor: Actor, input: DropInput): Promise<DoneView> {
    const space = actor.requireSpace();
    const p = await personOf(work, input.app, input.id);
    if (p.row_id) {
      await work.sql`DELETE FROM email.deliveries WHERE subscriber_id = ${p.row_id} AND status = 'queued'`;
      await work.deleteRows(subscribers, { id: p.row_id });
      if (p.member_id)
        work.record(
          new DomainEvent('plugin.email.app_news_off', 1, space, {
            appId: input.app,
            memberId: p.member_id,
          }),
        );
    }
    if (p.notify) await notifyOff(work, p, input.app);
    return new DoneView(true);
  }
}
