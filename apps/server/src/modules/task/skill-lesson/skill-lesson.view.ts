import type { SkillLessonRow } from '../task.tables';

// 교훈 줄의 응답 모양 (Moida 2 S4c). 콘솔(camelCase, 스킬 화면의 교훈) · MCP propose_lesson의 답(snake_case)

/** 콘솔의 교훈 한 줄 */
export class SkillLessonView {
  constructor(private readonly row: Readonly<SkillLessonRow>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      name: `${r.skill}/L${r.seq}`,
      skill: r.skill,
      seq: r.seq,
      body: r.body,
      status: r.status,
      seen: r.seen,
      helpful: r.helpful,
      harmful: r.harmful,
      sourceTaskId: r.source_task_id,
      byOwner: r.written_by === 'owner',
      replacedBy: r.replaced_by,
      version: r.version,
      createdAt: r.created_at.toISOString(),
      retiredAt: r.retired_at?.toISOString() ?? null,
    };
  }
}

/** 콘솔의 교훈 목록: 쓰는 줄 · 후보 먼저(도움 - 해로움이 큰 순), 그다음 내린 것(최근 순) */
export class SkillLessonListView {
  constructor(private readonly lessons: readonly SkillLessonView[]) {}

  toJSON() {
    return { lessons: this.lessons.map((l) => l.toJSON()) };
  }
}

/** propose_lesson의 답: 새 줄인지 · 같은 교훈을 한 번 더 센 것인지, 지금 상태 */
export class LessonProposedView {
  constructor(
    private readonly row: Readonly<SkillLessonRow>,
    private readonly merged: boolean,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      name: `${r.skill}/L${r.seq}`,
      status: r.status,
      seen: r.seen,
      merged: this.merged,
    };
  }
}
