import {
  type Actor,
  Command,
  NotFound,
  Operation,
  Read,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { appSettings, audienceOf, madeToday } from './app-mail';
import { AppMailView, AppSendDetailView } from './app-views';
import type { MailTemplate } from './mail-template';
import { NoticeMail } from './notice-mail';
import { appMail, sends } from './schema';
import { DoneView, NotifySwitchView, SendView } from './views';

// 앱 소식 메일의 관리 (2026-12-01, 관리자만): 앱마다 설정 · 받는 사람 수 · 최근 소식, 승인 화면의 미리 보기,
// 앱 관리 › 모듈 탭의 "새 글 소식 따로 보내기" 스위치

type AppInput = { app: string };

/** GET /api/p/email/apps/:app/mail: 앱 하나의 소식 메일 설정 · 받는 사람 수 · 오늘 만든 수 · 최근 소식 10개 */
export class AppMailRead extends Read<AppInput> {
  readonly name = 'appMail';
  readonly allow = Operation.OWNER;

  input(raw: unknown): AppInput {
    return this.fields(raw, (f) => ({ app: f.uuid('app') }));
  }

  async run(work: Work, actor: Actor, input: AppInput): Promise<AppMailView> {
    const space = actor.requireSpace();
    const settings = await appSettings(work, input.app);
    const people = await audienceOf(work, input.app);
    const recent = await work.rows(
      sends,
      { space_id: space, app_id: input.app, kind: 'app' },
      { order: ['created_at desc'], limit: 10 },
    );
    return new AppMailView(
      settings,
      people,
      await madeToday(work, input.app, settings.time_zone),
      recent.map((r) => new SendView(r, people.total)),
    );
  }
}

type SaveInput = AppInput & {
  dailyMax: number;
  quietFrom: number | null;
  quietTo: number | null;
  timeZone: string;
  senderName: string | null;
  postNotices: boolean;
};

/**
 * POST /api/p/email/apps/:app/mail { daily_max, quiet_from, quiet_to, time_zone, sender_name, post_notices }:
 * 앱 하나의 소식 메일 설정. 하루 한도는 1~3통, 보내지 않는 시간대는 둘 다 넣거나 둘 다 비운다
 */
export class AppMailSave extends Command<SaveInput> {
  readonly name = 'appMailSave';
  readonly allow = Operation.OWNER;

  input(raw: unknown): SaveInput {
    return this.fields(raw, (f) => ({
      app: f.uuid('app'),
      dailyMax: f.integer('daily_max', 1, 3),
      quietFrom: f.optionalInteger('quiet_from', 0, 23),
      quietTo: f.optionalInteger('quiet_to', 0, 23),
      timeZone: f.text('time_zone', 60).trim(),
      senderName: f.optionalText('sender_name', 50)?.replace(/\s+/g, ' ').trim() || null,
      postNotices: f.boolean('post_notices'),
    }));
  }

  async run(work: Work, actor: Actor, input: SaveInput): Promise<DoneView> {
    const space = actor.requireSpace();
    if ((input.quietFrom === null) !== (input.quietTo === null))
      throw new RuleViolation('보내지 않는 시간대는 시작과 끝을 함께 정해요');
    const [zone] = await work.sql<{ ok: boolean }[]>`
      SELECT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = ${input.timeZone}) AS ok`;
    if (!zone?.ok) throw new RuleViolation('모르는 시간대예요 (예: Asia/Seoul)');
    const values = {
      daily_max: input.dailyMax,
      quiet_from: input.quietFrom,
      quiet_to: input.quietTo,
      time_zone: input.timeZone,
      sender_name: input.senderName,
      post_notices: input.postNotices,
      updated_at: new Date(),
    };
    if (await work.exists(appMail, { app_id: input.app }))
      await work.updateRows(appMail, values, { app_id: input.app });
    else await work.insertRows(appMail, { app_id: input.app, space_id: space, ...values });
    return new DoneView(true);
  }
}

type SwitchInput = AppInput & { on: boolean };

/** POST /api/p/email/apps/:app/post-notices { on } (앱 관리 › 모듈의 스위치): 새 글마다 소식을 따로 만들지 */
export class PostNoticesSwitch extends Command<SwitchInput> {
  readonly name = 'postNoticesSwitch';
  readonly allow = Operation.OWNER;

  input(raw: unknown): SwitchInput {
    return this.fields(raw, (f) => ({ app: f.uuid('app'), on: f.boolean('on') }));
  }

  async run(work: Work, actor: Actor, input: SwitchInput): Promise<NotifySwitchView> {
    const space = actor.requireSpace();
    if (await work.exists(appMail, { app_id: input.app }))
      await work.updateRows(
        appMail,
        { post_notices: input.on, updated_at: new Date() },
        { app_id: input.app },
      );
    else
      await work.insertRows(appMail, {
        app_id: input.app,
        space_id: space,
        post_notices: input.on,
      });
    return new NotifySwitchView(input.on);
  }
}

/** GET /api/p/email/app-sends/:id: 승인 화면 · 콘솔이 보는 앱 소식 메일 한 통 (실제로 나갈 모양, 해지 열쇠만 자리 표시) */
export class GetAppSend extends Read<{ id: string }> {
  readonly name = 'getAppSend';
  readonly allow = Operation.OWNER;

  constructor(
    private readonly template: MailTemplate,
    private readonly site: string,
  ) {
    super();
  }

  input(raw: unknown): { id: string } {
    return this.fields(raw, (f) => ({ id: f.uuid('id') }));
  }

  async run(work: Work, actor: Actor, input: { id: string }): Promise<AppSendDetailView> {
    const space = actor.requireSpace();
    const row = await work.row(sends, { id: input.id, space_id: space });
    // 받는 사람 목록의 메일(2026-12-01)도 같은 승인 화면: 보내는 이름은 목록 이름, 수는 확인된 사람
    if (row?.kind === 'list') {
      const subject = `[${row.app_name ?? ''}] ${row.title}`;
      const html = this.template
        .named(row.app_name ?? '')
        .html(
          subject,
          NoticeMail.appParts(this.site, 'preview', row.app_name ?? '', row.body ?? ''),
        );
      const [people] = await work.sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM email.subscribers WHERE list_id = ${row.list_id} AND status = 'active'`;
      return new AppSendDetailView(row, people?.n ?? 0, html);
    }
    if (row?.kind !== 'app' || !row.app_id) throw new NotFound('없는 앱 소식 메일이에요');
    const settings = await appSettings(work, row.app_id);
    const sender = settings.sender_name ?? row.app_name ?? '';
    const subject = `[${sender}] ${row.title}`;
    const html = this.template
      .named(sender)
      .html(subject, NoticeMail.appParts(this.site, 'preview', sender, row.body ?? ''));
    return new AppSendDetailView(row, (await audienceOf(work, row.app_id)).total, html);
  }
}
