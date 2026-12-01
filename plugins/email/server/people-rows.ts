import {
  type Actor,
  Command,
  Operation,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { dropRow, notifyOff, setFlags } from './people-admin';
import { rowOf } from './people-all';
import { subscribers } from './schema';
import type { SubscriberAsked } from './tables';
import { DoneView } from './views';

// 메일 알림 › 사람 탭의 받는 곳 하나에 하는 동작 (2026-12-01, 원칙 7 · 8 그대로):
//   받는 것 끄기는 바로, 켜기는 그 사람에게 확인 메일(asked)을 보내고 그 사람이 골라야 켜진다.
//   회원 · 가입자의 줄은 끄기만 (동의는 회원이 앱의 내 정보에서 켠다). 끊기는 줄을 지운다 (회원 · 가입자면 코어가 동의를 끈다)

/** 확인 메일을 다시 보내기까지 (관리자의 다시 보내기) */
const RESEND_MS = 60 * 60_000;

function optionalBoolean(raw: unknown, name: string): boolean | null {
  const value = (raw as Record<string, unknown> | null)?.[name];
  return typeof value === 'boolean' ? value : null;
}

type SetInput = { id: string; posts: boolean | null; news: boolean | null; notify: boolean | null };

/**
 * POST /api/p/email/people/rows/:id { posts?, news?, notify? } (관리자): 앱 줄의 받는 것 바꾸기.
 * false는 바로 끈다. true는 확인 메일(본인이 골라야 켜짐). 회원 줄은 끄기만, 목록 · 가입자 줄은 끊기로
 */
export class RowSet extends Command<SetInput> {
  readonly name = 'peopleRowSet';
  readonly allow = Operation.OWNER;

  input(raw: unknown): SetInput {
    return this.fields(raw, (f) => ({
      id: f.uuid('id'),
      posts: optionalBoolean(raw, 'posts'),
      news: optionalBoolean(raw, 'news'),
      notify: optionalBoolean(raw, 'notify'),
    }));
  }

  async run(work: Work, actor: Actor, input: SetInput): Promise<DoneView> {
    const row = await rowOf(work, actor.requireSpace(), input.id);
    if (row.list_id || row.account_id) throw new RuleViolation('목록 · 가입자 소식은 끊기로 빼요');
    const member = row.member_id !== null;
    if (member && (input.posts === true || input.news === true || input.notify === true))
      throw new RuleViolation('회원의 받기는 회원이 앱의 내 정보에서 켜요');
    if (input.notify === true) throw new RuleViolation('회원 알림은 회원이 앱의 내 정보에서 켜요');
    if (input.notify === false) await notifyOff(work, row.member_id);
    const wants: [SubscriberAsked, boolean | null, 'post' | 'app'][] = [
      ['posts', input.posts, 'post'],
      ['news', input.news, 'app'],
    ];
    if (wants.some(([, on]) => on !== null)) await setFlags(work, row, wants);
    return new DoneView(true);
  }
}

type IdInput = { id: string };

/** POST /api/p/email/people/rows/:id/remove (관리자): 끊기. 회원의 앱 소식 · 가입자 소식이면 코어가 동의도 끈다 */
export class RowRemove extends Command<IdInput> {
  readonly name = 'peopleRowRemove';
  readonly allow = Operation.OWNER;

  input(raw: unknown): IdInput {
    return this.fields(raw, (f) => ({ id: f.uuid('id') }));
  }

  async run(work: Work, actor: Actor, input: IdInput): Promise<DoneView> {
    await dropRow(work, await rowOf(work, actor.requireSpace(), input.id));
    return new DoneView(true);
  }
}

/**
 * POST /api/p/email/people/rows/:id/resend (관리자): 확인 메일 다시 보내기 (구독 확인 · 켜기 확인). 한 시간에 한 번.
 * 같은 신청(열쇠)의 줄들이 함께 다시 간다
 */
export class RowResend extends Command<IdInput> {
  readonly name = 'peopleRowResend';
  readonly allow = Operation.OWNER;

  input(raw: unknown): IdInput {
    return this.fields(raw, (f) => ({ id: f.uuid('id') }));
  }

  async run(work: Work, actor: Actor, input: IdInput): Promise<DoneView> {
    const row = await rowOf(work, actor.requireSpace(), input.id);
    const pending = row.status === 'pending';
    if (!pending && row.asked.length === 0) throw new RuleViolation('확인을 기다리는 것이 없어요');
    const sent = pending ? row.confirm_sent_at : row.ask_sent_at;
    if (!sent) return new DoneView(false);
    if (Date.now() - sent.getTime() < RESEND_MS)
      throw new RuleViolation('확인 메일은 한 시간에 한 번 다시 보내요');
    if (pending)
      await work.updateRows(
        subscribers,
        { confirm_sent_at: null },
        { token: row.token, status: 'pending' },
      );
    else await work.updateRows(subscribers, { ask_sent_at: null }, { id: row.id });
    return new DoneView(true);
  }
}

/** POST /api/p/email/people/rows/:id/withdraw (관리자): 확인 요청 거두기. 확인 전 신청은 줄을 지우고, 켜기 요청은 asked를 비운다 */
export class RowWithdraw extends Command<IdInput> {
  readonly name = 'peopleRowWithdraw';
  readonly allow = Operation.OWNER;

  input(raw: unknown): IdInput {
    return this.fields(raw, (f) => ({ id: f.uuid('id') }));
  }

  async run(work: Work, actor: Actor, input: IdInput): Promise<DoneView> {
    const row = await rowOf(work, actor.requireSpace(), input.id);
    if (row.status === 'pending') await work.deleteRows(subscribers, { id: row.id });
    else if (row.asked.length > 0)
      await work.updateRows(subscribers, { asked: [] }, { id: row.id });
    else return new DoneView(false);
    return new DoneView(true);
  }
}

type MemberInput = { member: string };

/** POST /api/p/email/people/members/:member/notify-off (관리자): 회원 알림만 켠 회원의 알림 메일 끄기 (켜기는 회원이) */
export class MemberNotifyOff extends Command<MemberInput> {
  readonly name = 'peopleNotifyOff';
  readonly allow = Operation.OWNER;

  input(raw: unknown): MemberInput {
    return this.fields(raw, (f) => ({ member: f.uuid('member') }));
  }

  async run(work: Work, actor: Actor, input: MemberInput): Promise<DoneView> {
    actor.requireSpace();
    await notifyOff(work, input.member);
    return new DoneView(true);
  }
}
