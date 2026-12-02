import {
  type Actor,
  Command,
  DomainEvent,
  NotFound,
  Operation,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { notifyApps, notifyMembers, notifyNotes } from './schema';
import { newToken } from './subscriptions';
import { DoneView, NotifyQueuedView, NotifySwitchView } from './views';

// 회원 한 사람 알림 메일 (2026-11-29, 사용자 "추천대로" B안, 원칙 7의 예외). 앱 함수가 회원 한 사람에게 짧은 알림을 보낸다:
//   moida.module('email').notify({ member_id, subject, body }) (앱 함수만, Operation.FUNCTION — REST · MCP로는 없는 경로)
//   보내지는 때: 관리자가 앱 관리 › 모듈에서 이 앱의 "회원 알림 메일"을 켰고(notify_apps, 앱 코드 · moida.json으로는 못 켠다),
//     그 회원이 내 정보 · 참여 화면에서 이 앱의 알림 메일 받기를 켰을 때(코어가 community.member.notify로 알려 notify_members).
//   한도: 회원마다 하루(UTC) 5개. 10분 안의 알림은 한 통으로 묶어 에이전트(deliver)이 보내고, 하루 · 한 달 상한(MailGate의 몫)을 지난다.
//   주소는 보낼 때만 코어에 묻는다(lookup member-address, 서버 자신만). 앱 · AI는 회원 id만 안다.
//   메일마다 해지 링크 · 원클릭 해지 머리글. 끊으면 plugin.email.notify_off { appId, memberId }로 코어가 받기를 끈다.
//   광고 · 홍보는 이 길이 아니라 승인을 거치는 가입자 소식 메일(news.ts)로 보낸다

/** 회원 한 사람이 하루(UTC)에 받을 수 있는 알림 수 */
export const NOTIFY_DAILY = 5;
const SUBJECT_MAX = 80;
const BODY_MAX = 2000;

type SyncInput = { spaceId: string; appId: string; memberId: string; on: boolean };

/** community.member.notify: 회원이 이 앱의 알림 메일 받기를 켜고 껐다 (서버 자신). 두 번 와도 같다 */
export class SyncMemberNotify extends Command<SyncInput> {
  readonly name = 'syncMemberNotify';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): SyncInput {
    return this.fields(raw, (f) => ({
      spaceId: f.uuid('spaceId'),
      appId: f.uuid('appId'),
      memberId: f.uuid('memberId'),
      on: f.boolean('on'),
    }));
  }

  async run(work: Work, _actor: Actor, input: SyncInput): Promise<DoneView> {
    const found = await work.row(notifyMembers, { member_id: input.memberId });
    if (!input.on) {
      if (!found) return new DoneView(false);
      await work.deleteRows(notifyNotes, { member_id: input.memberId, status: 'queued' });
      await work.deleteRows(notifyMembers, { member_id: input.memberId });
      return new DoneView(true);
    }
    if (found) return new DoneView(false);
    await work.insertRows(notifyMembers, {
      member_id: input.memberId,
      space_id: input.spaceId,
      app_id: input.appId,
      token: newToken(),
    });
    return new DoneView(true);
  }
}

type NotifyInput = { memberId: string; subject: string; body: string };

/**
 * moida.module('email').notify({ member_id, subject, body }) (앱 함수만): 회원 한 사람에게 갈 알림 하나를 대기열에.
 * 관리자가 이 앱을 켜지 않았으면 422. 받기를 켜지 않은 회원 · 이 앱의 회원이 아닌 id · 하루 한도는 보내지 않고 까닭만 답한다
 * (다른 앱 회원의 받기 여부가 드러나지 않게 이 앱의 회원이 아닌 id도 off와 같다)
 */
export class Notify extends Command<NotifyInput> {
  readonly name = 'notify';
  readonly allow = Operation.FUNCTION;

  input(raw: unknown): NotifyInput {
    return this.fields(raw, (f) => ({
      memberId: f.uuid('member_id'),
      subject: f.text('subject', SUBJECT_MAX).replace(/\s+/g, ' ').trim(),
      body: f.text('body', BODY_MAX).trim(),
    }));
  }

  async run(work: Work, _actor: Actor, input: NotifyInput): Promise<NotifyQueuedView> {
    // 앱 함수가 부른 것만 (코어가 앱과 곳 app-fn:<앱>을 붙인다)
    if (!work.appId || work.place !== `app-fn:${work.appId}`)
      throw new NotFound('없는 모듈 동작이에요');
    const app = await work.row(notifyApps, { app_id: work.appId });
    if (!app)
      throw new RuleViolation(
        '이 앱의 회원 알림 메일이 꺼져 있어요 (관리자가 앱 관리 › 모듈에서 켜요)',
      );
    if (!input.subject || !input.body) throw new RuleViolation('제목과 본문을 모두 적어요');
    const member = await work.row(notifyMembers, { member_id: input.memberId });
    if (!member || member.app_id !== work.appId) return new NotifyQueuedView(false, 'off');
    const [today] = await work.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM email.notify_notes
      WHERE member_id = ${input.memberId}
        AND created_at >= (now() AT TIME ZONE 'UTC')::date AT TIME ZONE 'UTC'`;
    if ((today?.n ?? 0) >= NOTIFY_DAILY) return new NotifyQueuedView(false, 'daily_limit');
    await work.insertRows(notifyNotes, {
      space_id: member.space_id,
      app_id: work.appId,
      member_id: input.memberId,
      subject: input.subject,
      body: input.body,
    });
    return new NotifyQueuedView(true, null);
  }
}

type SwitchInput = { app: string; on: boolean };

/**
 * POST /api/p/email/apps/:app/notify { on } (관리자, 앱 관리 › 모듈의 스위치): 이 앱의 회원 알림 메일을 켜고 끈다.
 * 끄면 아직 보내지 않은 알림을 뺀다 (회원의 받기 설정은 남는다)
 */
export class NotifySwitch extends Command<SwitchInput> {
  readonly name = 'notifySwitch';
  readonly allow = Operation.OWNER;

  input(raw: unknown): SwitchInput {
    return this.fields(raw, (f) => ({ app: f.uuid('app'), on: f.boolean('on') }));
  }

  async run(work: Work, actor: Actor, input: SwitchInput): Promise<NotifySwitchView> {
    const space = actor.requireSpace();
    const found = await work.row(notifyApps, { app_id: input.app });
    if (input.on && !found)
      await work.insertRows(notifyApps, { app_id: input.app, space_id: space });
    if (!input.on && found) {
      await work.deleteRows(notifyNotes, { app_id: input.app, status: 'queued' });
      await work.deleteRows(notifyApps, { app_id: input.app });
    }
    return new NotifySwitchView(input.on);
  }
}

type TokenInput = { token: string };

/**
 * POST /api/p/email/notify-off/:token: 알림 메일의 해지 링크 · 원클릭 해지 (방문자). 줄과 보내지 않은 알림을 지우고
 * 코어가 회원의 받기를 끄게 알린다 (내 정보와 어긋나지 않게). 없는 열쇠도 같은 답 (두 번 눌러도 같다)
 */
export class NotifyOff extends Command<TokenInput> {
  readonly name = 'notifyOff';
  readonly allow = Operation.ANYONE;

  input(raw: unknown): TokenInput {
    const token = String((raw as { token?: unknown } | null)?.token ?? '');
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) throw new NotFound('끊을 알림 메일이 없어요');
    return { token };
  }

  async run(work: Work, _actor: Actor, input: TokenInput): Promise<DoneView> {
    const found = await work.row(notifyMembers, { token: input.token });
    if (!found) return new DoneView(false);
    await work.deleteRows(notifyNotes, { member_id: found.member_id, status: 'queued' });
    await work.deleteRows(notifyMembers, { member_id: found.member_id });
    work.record(
      new DomainEvent('plugin.email.notify_off', 1, found.space_id, {
        appId: found.app_id,
        memberId: found.member_id,
      }),
    );
    return new DoneView(true);
  }
}
