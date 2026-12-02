import type { ProfileNoteRow } from '../task.tables';

// 나에 대한 기록의 응답 모양 (Moida 2 S4b). 콘솔(camelCase) · get_settings(snake_case, propose_setting profile의 칸과 같은 이름)이
// 보는 칸이 달라 View를 나눈다. 에이전트의 지시문에 싣는 줄(next_jobs의 profile)은 JobView가 그린다

/** 콘솔의 기록 한 줄 (설정 › 기록) */
export class ProfileNoteView {
  constructor(private readonly row: Readonly<ProfileNoteRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      block: r.block,
      body: r.body,
      certainty: r.certainty,
      writtenBy: r.written_by,
      source: r.source,
      fromApproval: r.approval_id !== null,
      endedAt: r.ended_at?.toISOString() ?? null,
      endedBy: r.ended_by,
      version: r.version,
      createdAt: r.created_at.toISOString(),
    };
  }
}

/** 콘솔의 기록: 끝내지 않은 줄(블록 · 쓴 순서) 다음에 최근에 끝낸 줄 */
export class ProfileListView {
  constructor(
    private readonly live: readonly ProfileNoteView[],
    private readonly ended: readonly ProfileNoteView[],
  ) {}

  toJSON() {
    return { notes: this.live.map((n) => n.toJSON()), ended: this.ended.map((n) => n.toJSON()) };
  }
}

/** get_settings { kind: profile }의 한 줄. 제안의 지금 값도 이 모양이다 */
export class ProfileSettingView {
  constructor(private readonly row: Readonly<ProfileNoteRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      version: r.version,
      block: r.block,
      body: r.body,
      certainty: r.certainty,
      written_by: r.written_by,
      source: r.source,
    };
  }
}

/** get_settings { kind: profile }: 끝내지 않은 줄 모두 */
export class ProfileSettingsView {
  constructor(private readonly rows: readonly Readonly<ProfileNoteRow>[]) {}

  toJSON() {
    return { notes: this.rows.map((r) => new ProfileSettingView(r).toJSON()) };
  }
}
