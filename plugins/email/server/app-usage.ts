import { type Actor, Operation, Read, type Work } from '../../../apps/server/src/plugin-api';

type AppUsageInput = { app: string };

type Counts = {
  active: number;
  pending: number;
  notify_on: boolean;
  members: number;
  sent: number;
  news_members: number;
  post_notices: boolean;
};

/** 앱 하나의 메일 모듈 사용량 (콘솔 앱 관리 › 모듈 탭) */
export class AppUsageView {
  constructor(
    private readonly app: string,
    private readonly c: Counts,
  ) {}

  toJSON() {
    return {
      /** 구독 중 · 확인 메일을 기다리는 구독, 회원 알림 메일 (받기를 켠 회원 · 오늘 보낸 알림) */
      lines: [
        { label: '구독 중', value: this.c.active },
        { label: '확인 기다림', value: this.c.pending },
        { label: '알림 메일 받는 회원', value: this.c.members },
        { label: '오늘 보낸 회원 알림', value: this.c.sent },
        { label: '앱 소식 받는 회원', value: this.c.news_members },
      ],
      /**
       * 관리자만 바꾸는 스위치 (2026-11-29): 모듈 탭이 플러그인을 몰라도 그린다. 누르면 POST /api/p/<플러그인>/<path> { on }.
       * 앱 코드 · moida.json으로는 켤 수 없다
       */
      switches: [
        {
          key: 'notify',
          label: '회원 알림 메일',
          on: this.c.notify_on,
          help: "앱 함수가 moida.module('email').notify로 회원 한 사람에게 알림을 보내요. 알림 메일 받기를 켠 회원에게만, 하루 5개까지, 10분 안의 알림은 한 통으로 가요. 광고 · 홍보는 보내지 않아요 (소식 메일은 승인 뒤)",
          path: `apps/${this.app}/notify`,
        },
        {
          key: 'postNotices',
          label: '새 글마다 소식 메일',
          on: this.c.post_notices,
          help: '글이 공개될 때마다 보낼 소식을 만들어요. 앱 함수 · 에이전트가 매일 요약을 보내는 앱이면 꺼요. 하루 한도 · 보내지 않는 시간대는 일 › 메일 구독에서 정해요',
          path: `apps/${this.app}/post-notices`,
        },
      ],
    };
  }
}

/**
 * GET /api/p/email/apps/:app/usage (관리자, 플러그인 API 0.17 목록 파일 app.usage): 그 앱의 구독자 수 · 회원 알림 메일.
 * 앱 모듈 탭이 플러그인을 몰라도 그리게 { lines: [{ label, value }], switches } 모양으로 답한다
 */
export class AppUsage extends Read<AppUsageInput> {
  readonly name = 'appUsage';
  readonly allow = Operation.OWNER;

  input(raw: unknown): AppUsageInput {
    return this.fields(raw, (f) => ({ app: f.uuid('app') }));
  }

  async run(work: Work, actor: Actor, input: AppUsageInput): Promise<AppUsageView> {
    actor.requireSpace();
    const [row] = await work.sql<Counts[]>`
      SELECT
        (SELECT count(*) FROM email.subscribers WHERE app_id = ${input.app} AND status = 'active')::int AS active,
        (SELECT count(*) FROM email.subscribers WHERE app_id = ${input.app} AND status = 'pending')::int AS pending,
        EXISTS (SELECT 1 FROM email.notify_apps WHERE app_id = ${input.app}) AS notify_on,
        (SELECT count(*) FROM email.notify_members WHERE app_id = ${input.app})::int AS members,
        (SELECT count(*) FROM email.notify_notes WHERE app_id = ${input.app} AND status = 'sent'
           AND sent_at >= (now() AT TIME ZONE 'UTC')::date AT TIME ZONE 'UTC')::int AS sent,
        (SELECT count(*) FROM email.subscribers WHERE app_id = ${input.app} AND member_id IS NOT NULL)::int AS news_members,
        coalesce((SELECT post_notices FROM email.app_mail WHERE app_id = ${input.app}), true) AS post_notices`;
    return new AppUsageView(
      input.app,
      row ?? {
        active: 0,
        pending: 0,
        notify_on: false,
        members: 0,
        sent: 0,
        news_members: 0,
        post_notices: true,
      },
    );
  }
}
