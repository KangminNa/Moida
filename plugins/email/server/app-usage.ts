import { type Actor, Operation, Read, type Work } from '../../../apps/server/src/plugin-api';

type AppUsageInput = { app: string };

/** 앱 하나의 메일 모듈 사용량 (콘솔 앱 관리 › 모듈 탭) */
export class AppUsageView {
  constructor(
    private readonly active: number,
    private readonly pending: number,
  ) {}

  toJSON() {
    return {
      /** 구독 중 · 확인 메일을 기다리는 구독 */
      lines: [
        { label: '구독 중', value: this.active },
        { label: '확인 기다림', value: this.pending },
      ],
    };
  }
}

/**
 * GET /api/p/email/apps/:app/usage (관리자, 플러그인 API 0.17 목록 파일 app.usage): 그 앱의 구독자 수.
 * 앱 모듈 탭이 플러그인을 몰라도 그리게 { lines: [{ label, value }] } 모양으로 답한다
 */
export class AppUsage extends Read<AppUsageInput> {
  readonly name = 'appUsage';
  readonly allow = Operation.OWNER;

  input(raw: unknown): AppUsageInput {
    return this.fields(raw, (f) => ({ app: f.text('app', 40) }));
  }

  async run(work: Work, actor: Actor, input: AppUsageInput): Promise<AppUsageView> {
    actor.requireSpace();
    const [row] = await work.sql<{ active: number; pending: number }[]>`
      SELECT count(*) FILTER (WHERE status = 'active')::int AS active,
             count(*) FILTER (WHERE status = 'pending')::int AS pending
      FROM email.subscribers WHERE app_id::text = ${input.app}`;
    return new AppUsageView(row?.active ?? 0, row?.pending ?? 0);
  }
}
