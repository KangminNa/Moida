import type { ChatUpdateRow } from '../task.tables';

// next_jobs의 일에 함께 싣는 조각 (job.view.ts가 길어 나눔): 실행의 세션 키 · 대화의 소식. 모양은 MCP 도구라 snake_case

/**
 * 이번 실행의 세션 키와 CLI 세션 (기획서 결정 2026-11-17, RunLineage). 작업 세션에 기록하지 않는 일에는 없다.
 * keep: 러너가 CLI 세션 파일을 남겨도 되는지 (브라우저 · 샌드박스 일은 false). resume: 재개할 수 있는 CLI 세션 (서버의 후보,
 * 러너는 세션 파일이 있고 앞 실행이 잘 끝났을 때만 재개한다)
 */
export class JobRunView {
  constructor(
    private readonly lineage: string,
    private readonly keep: boolean,
    private readonly resume: string | null,
    /** 도중에 온 말을 이 실행이 듣는다: report_progress의 답 say로 온다 (2026-12-29) */
    private readonly hears: boolean,
    /** 갈라 열 터미널 세션의 번호 (허브.md 5p-7). 못 열면 payload의 앞 이야기로 시작한다 */
    private readonly fork: string | null = null,
  ) {}

  toJSON() {
    return {
      lineage: this.lineage,
      keep: this.keep,
      resume: this.resume === null ? null : { cli_session: this.resume },
      hears: this.hears,
      ...(this.fork === null ? {} : { fork: { cli_session: this.fork } }),
    };
  }
}

/**
 * 대화의 일에 실어 보내는 소식 (next_jobs의 chat_updates, 2차 1-1): 이 회차에 덧붙인 말, 그리고 이 일 아래 팀원이 남긴 소식
 * (중간 보고 · 정한 것 · 가정). 둘 다 자료다: 지시는 관리자의 말(덧붙인 말 포함)뿐이다
 */
export class JobChatView {
  constructor(
    private readonly appended: readonly Readonly<ChatUpdateRow>[],
    private readonly team: readonly Readonly<ChatUpdateRow & { agent: string | null }>[],
  ) {}

  /** 일하는 중에 붙인 사진까지 실은 payload: 러너는 회차의 참조와 똑같이 받는다 */
  payloadOf(payload: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> {
    const said = this.appended.flatMap(
      (u) => (u.data as { refs?: readonly unknown[] } | null)?.refs ?? [],
    );
    if (said.length === 0) return payload;
    const refs = Array.isArray(payload.refs) ? payload.refs : [];
    return { ...payload, refs: [...refs, ...said] };
  }

  get empty(): boolean {
    return this.appended.length === 0 && this.team.length === 0;
  }

  toJSON() {
    return {
      appended: this.appended.map((u) => ({ n: Number(u.n), text: u.text })),
      team: this.team.map((u) => ({ n: Number(u.n), kind: u.kind, agent: u.agent, text: u.text })),
    };
  }
}
