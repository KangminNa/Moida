import {
  Actor,
  Command,
  DomainEvent,
  NotFound,
  Operation,
  Read,
  type RequestFields,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { APP_ACTION, audienceOf, checkRoom, startApp } from './app-mail';
import { AppAudienceView, AppSendMadeView } from './app-views';
import { type DecidedInput, NewsDecision } from './news';
import { sends, subscribers } from './schema';
import { newToken } from './subscriptions';
import type { SendRow } from './tables';
import { DoneView } from './views';

// 앱 소식 메일 (2026-12-01, 사용자 "A로 해줘": 보낼 때마다 승인, 원칙 7 그대로). 앱의 받는 사람(구독자 + 동의한 회원)에게
// 그 앱의 소식을 보낸다. 부르는 길은 둘이고 어느 쪽이든 사람이 정해야 나간다:
//   앱 함수: moida.module('email').audience() · broadcast({ request_id, subject, body, posts? }) → 보낼 준비(ready).
//     관리자가 콘솔(일 › 메일 구독)에서 보내기를 누르면 나간다 (새 글 소식과 같은 길)
//   에이전트: mail_audience · mail_app_draft → 초안(draft) → 능력 도구 email_app_send(결재 email.app.send) → 승인되면 나간다
// 주소는 앱 함수 · AI · 앱 코드로 나가지 않는다 (수만 답한다). 앱마다 하루 한도 · 보내지 않는 시간대는 app-mail.ts

const SUBJECT_MAX = 150;
const BODY_MAX = 20000;
const POSTS_MAX = 10;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type MemberNewsInput = { spaceId: string; appId: string; memberId: string; on: boolean };

/** community.member.news: 회원이 이 앱 소식 받기를 켜고 껐다 (서버 자신). 주소는 지금 코어에 묻는다. 두 번 와도 같다 */
export class SyncMemberNews extends Command<MemberNewsInput> {
  readonly name = 'syncMemberNews';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): MemberNewsInput {
    return this.fields(raw, (f) => ({
      spaceId: f.uuid('spaceId'),
      appId: f.uuid('appId'),
      memberId: f.uuid('memberId'),
      on: f.boolean('on'),
    }));
  }

  async run(work: Work, _actor: Actor, input: MemberNewsInput): Promise<DoneView> {
    const address = input.on
      ? (await work.lookup('member-news-address', [input.memberId])).get(input.memberId)
      : undefined;
    const name = address ? (await work.lookup('app', [input.appId])).get(input.appId) : undefined;
    const found = await work.row(subscribers, { member_id: input.memberId });
    if (!address || !name) {
      if (!found) return new DoneView(false);
      await work.sql`DELETE FROM email.deliveries WHERE subscriber_id = ${found.id} AND status = 'queued'`;
      await work.deleteRows(subscribers, { id: found.id });
      return new DoneView(true);
    }
    if (found) {
      if (found.address !== address || found.app_name !== name)
        await work.updateRows(
          subscribers,
          { address, app_name: name.slice(0, 100) },
          { id: found.id },
        );
      return new DoneView(false);
    }
    await work.insertRows(subscribers, {
      space_id: input.spaceId,
      app_id: input.appId,
      app_name: name.slice(0, 100),
      member_id: input.memberId,
      address,
      status: 'active',
      token: newToken(),
      confirmed_at: new Date(),
    });
    return new DoneView(true);
  }
}

/** 앱 함수가 부른 것만 (코어가 앱과 곳 app-fn:<앱>을 붙인다). 답은 앱 id */
function functionApp(work: Work): string {
  if (!work.appId || work.place !== `app-fn:${work.appId}`)
    throw new NotFound('없는 모듈 동작이에요');
  return work.appId;
}

/** moida.module('email').audience() (앱 함수만): 이 앱의 받는 사람 수 */
export class Audience extends Read<Record<string, never>> {
  readonly name = 'audience';
  readonly allow = Operation.FUNCTION;

  input(): Record<string, never> {
    return {};
  }

  async run(work: Work): Promise<AppAudienceView> {
    return new AppAudienceView(await audienceOf(work, functionApp(work)));
  }
}

export type MailInput = {
  requestId: string;
  subject: string;
  body: string;
  posts: readonly string[];
};

/** 제목 · 본문 · 연결 글을 읽는다 (함수 · 에이전트가 같은 모양) */
export function readMail(f: RequestFields): MailInput {
  const posts = f.optionalTextList('posts', POSTS_MAX, 36) ?? [];
  for (const p of posts) if (!UUID.test(p)) f.reject('posts', '글 id(UUID)의 목록이어야 해요');
  return {
    requestId: f.text('request_id', 100),
    subject: f.text('subject', SUBJECT_MAX).replace(/\s+/g, ' ').trim(),
    body: f.text('body', BODY_MAX).trim(),
    posts,
  };
}

/** 같은 request_id면 그 소식, 아니면 검사한 뒤 새로 (상태는 부른 길이 정한다) */
async function makeSend(
  work: Work,
  spaceId: string,
  appId: string,
  requestId: string,
  input: MailInput,
  source: 'function' | 'agent',
): Promise<AppSendMadeView> {
  const before = await work.row(sends, { space_id: spaceId, request_id: requestId });
  if (before) return new AppSendMadeView(before, await audienceOf(work, appId));
  if (!input.subject || !input.body) throw new RuleViolation('제목과 본문을 모두 적어요');
  const name = (await work.lookup('app', [appId])).get(appId);
  if (!name) throw new RuleViolation('공개된 앱만 소식 메일을 보내요');
  const people = await checkRoom(work, appId);
  await work.insertRows(sends, {
    space_id: spaceId,
    kind: 'app',
    app_id: appId,
    app_name: name.slice(0, 100),
    title: input.subject,
    body: input.body,
    posts: [...input.posts],
    request_id: requestId,
    source,
    status: source === 'agent' ? 'draft' : 'ready',
  });
  const made = await work.row(sends, { space_id: spaceId, request_id: requestId });
  if (!made) throw new Error('소식을 남기지 못했어요');
  return new AppSendMadeView(made, people);
}

/**
 * moida.module('email').broadcast({ request_id, subject, body, posts? }) (앱 함수만): 이 앱의 받는 사람에게 보낼 소식 한 통을
 * 보낼 준비(ready)로 남긴다. 보내지 않는다: 관리자가 콘솔에서 보내기를 눌러야 나간다 (원칙 7)
 */
export class Broadcast extends Command<MailInput> {
  readonly name = 'broadcast';
  readonly allow = Operation.FUNCTION;

  input(raw: unknown): MailInput {
    return this.fields(raw, readMail);
  }

  async run(work: Work, _actor: Actor, input: MailInput): Promise<AppSendMadeView> {
    const appId = functionApp(work);
    if (!work.appSpaceId) throw new NotFound('없는 모듈 동작이에요');
    return makeSend(
      work,
      work.appSpaceId,
      appId,
      `fn:${appId}:${input.requestId}`,
      input,
      'function',
    );
  }
}

type AppInput = { app: string };

/** 도구의 app 칸: 앱 id 또는 주소(slug) → 공개 앱 id */
async function appIdOf(work: Work, app: string): Promise<string> {
  if (UUID.test(app)) return app.toLowerCase();
  const id = (await work.lookup('app-id', [app])).get(app);
  if (!id) throw new NotFound('공개된 앱이 아니에요');
  return id;
}

/** mail_audience (작업 토큰): 앱의 소식 메일을 받는 사람 수 */
export class AudienceTool extends Read<AppInput> {
  readonly name = 'mailAudience';
  readonly allow = Actor.AGENT;

  input(raw: unknown): AppInput {
    return this.fields(raw, (f) => ({ app: f.text('app', 100) }));
  }

  async run(work: Work, _actor: Actor, input: AppInput): Promise<AppAudienceView> {
    return new AppAudienceView(await audienceOf(work, await appIdOf(work, input.app)));
  }
}

/** mail_app_draft (작업 토큰): 앱 소식 메일 초안. 보내지 않는다: 답의 send_id로 능력 도구 email_app_send(결재 email.app.send) */
export class DraftAppMail extends Command<MailInput & AppInput> {
  readonly name = 'draftAppMail';
  readonly allow = Actor.AGENT;

  input(raw: unknown): MailInput & AppInput {
    return this.fields(raw, (f) => ({ ...readMail(f), app: f.text('app', 100) }));
  }

  async run(work: Work, actor: Actor, input: MailInput & AppInput): Promise<AppSendMadeView> {
    const space = actor.requireSpace();
    const appId = await appIdOf(work, input.app);
    const requestId = `${actor.id ?? 'agent'}:${input.requestId}`;
    return makeSend(work, space, appId, requestId, input, 'agent');
  }
}

/**
 * email.app.send가 승인되면 (task.approval.granted): 보내기 시작 (글을 기다리거나 대기열로).
 * 결과(plugin.email.app_started: approvalId · outcome)는 코어가 받아 기다리던 작업을 끝낸다. 두 번 와도 한 번
 */
export class SendApprovedApp extends NewsDecision {
  readonly name = 'sendApprovedApp';

  async run(work: Work, _actor: Actor, input: DecidedInput): Promise<DoneView> {
    if (input.action !== APP_ACTION) return new DoneView(false);
    // 받는 사람 목록의 메일(kind list, lists.ts)도 같은 결재 · 같은 발송 길 (2026-12-01)
    const found: SendRow | null = input.targetId
      ? await work.row(sends, { id: input.targetId, space_id: input.spaceId })
      : null;
    const send = found && (found.kind === 'app' || found.kind === 'list') ? found : null;
    const again = send !== null && send.approval_id === input.approvalId;
    const problem = !send
      ? '승인한 앱 소식 메일을 찾을 수 없어요'
      : again || send.status === 'draft'
        ? null
        : '이미 보냈거나 취소한 앱 소식 메일이에요';
    if (send && !again && !problem) {
      await work.updateRows(sends, { approval_id: input.approvalId }, { id: send.id });
      await startApp(work, { ...send, approval_id: input.approvalId });
    }
    work.record(
      new DomainEvent('plugin.email.app_started', 1, input.spaceId, {
        approvalId: input.approvalId,
        outcome: problem ? 'failed' : 'done',
        ...(problem ? { error: problem } : {}),
      }),
    );
    return new DoneView(true);
  }
}

/** email.app.send가 반려 · 수정 요청 · 취소되면 그 초안(앱 소식 · 받는 사람 목록)을 보내지 않는다 */
export class DropApp extends NewsDecision {
  readonly name = 'dropApp';

  async run(work: Work, _actor: Actor, input: DecidedInput): Promise<DoneView> {
    if (input.action !== APP_ACTION || !input.targetId) return new DoneView(false);
    const found = await work.row(sends, { id: input.targetId, space_id: input.spaceId });
    if (!found || (found.kind !== 'app' && found.kind !== 'list') || found.status !== 'draft')
      return new DoneView(false);
    await work.updateRows(
      sends,
      { status: 'cancelled', finished_at: new Date() },
      { id: found.id },
    );
    return new DoneView(true);
  }
}
