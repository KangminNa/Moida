import { TableRepository } from '../../platform';
import { skillLessons } from '../task.schema';
import type { SkillLessonRow } from '../task.tables';
import { type LessonLine, LessonLines } from './lesson-lines.policy';
import { LessonMarks } from './lesson-marks.policy';
import { SkillLesson } from './skill-lesson';

// task.skill_lessons ↔ SkillLesson, 그리고 세기의 근거 task.skill_lesson_marks (추가만).
// 횟수는 엔티티를 거치지 않고 근거를 넣은 만큼만 더한다: 같은 근거(판정 작업 · 결재)는 UNIQUE라 두 번 와도 한 번이고,
// version을 올리지 않아 관리자의 내리기와 겨루지 않는다. 해로움이 많아진 AI의 줄은 같은 자리에서 내린다 (LessonLines.harmful)
export class SkillLessonRepository extends TableRepository<SkillLessonRow, SkillLesson> {
  protected readonly table = skillLessons;
  protected readonly noun = '교훈';

  protected toEntity(row: SkillLessonRow): SkillLesson {
    return SkillLesson.restore(row);
  }

  /** 새 줄의 번호: 공간 · 스킬마다 잠그고 가장 큰 번호 + 1 */
  async nextSeq(spaceId: string, skill: string): Promise<number> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`task.skill_lessons:${spaceId}:${skill}`}, 0))`;
    const [row] = await this.sql<{ seq: number }[]>`
      SELECT coalesce(max(seq), 0) + 1 AS seq FROM task.skill_lessons
      WHERE space_id = ${spaceId} AND skill = ${skill}`;
    return Number(row?.seq ?? 1);
  }

  /** 스킬의 살아 있는 줄 (후보 · 쓰는 줄)을 잠근다: 같은 교훈을 찾을 때 */
  async liveLocked(spaceId: string, skill: string): Promise<SkillLesson[]> {
    return this.find({ space_id: spaceId, skill }, { lock: true }).then((all) =>
      all.filter((l) => l.live),
    );
  }

  /** 이 일이 낸 교훈 수 (일 하나의 한도) */
  async countFrom(spaceId: string, taskId: string): Promise<number> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM task.skill_lessons
      WHERE space_id = ${spaceId} AND source_task_id = ${taskId}`;
    return Number(row?.n ?? 0);
  }

  /** 이름(<스킬>/L<n>)으로 잠근다. 없으면 null */
  async lockByName(spaceId: string, name: string): Promise<SkillLesson | null> {
    const found = LessonMarks.parse(name);
    if (!found) return null;
    return this.findOne({ space_id: spaceId, skill: found.skill, seq: found.seq }, { lock: true });
  }

  /** 러너에게 얹을 줄: 그 스킬의 쓰는 줄 (도움 - 해로움이 큰 것부터 PER_SKILL개) */
  forSkill(spaceId: string, skill: string): Promise<LessonLine[]> {
    return this.sql<LessonLine[]>`
      SELECT skill, seq, body, helpful, harmful, source_task_id FROM task.skill_lessons
      WHERE space_id = ${spaceId} AND skill = ${skill} AND status = 'active'
      ORDER BY helpful - harmful DESC, seq LIMIT ${LessonLines.PER_SKILL}`;
  }

  /** 작업 하나와 그 아래 하위 작업들이 따랐다고 적은 교훈 이름 (result.lessons) */
  async followedIn(spaceId: string, rootTaskId: string): Promise<string[]> {
    const rows = await this.sql<{ name: string }[]>`
      WITH RECURSIVE tree AS (
        SELECT id, result FROM task.tasks WHERE space_id = ${spaceId} AND id = ${rootTaskId}
        UNION ALL
        SELECT t.id, t.result FROM task.tasks t JOIN tree ON t.parent_id = tree.id
      )
      SELECT DISTINCT l.value AS name
      FROM tree, jsonb_array_elements_text(
        CASE WHEN jsonb_typeof(tree.result->'lessons') = 'array' THEN tree.result->'lessons' ELSE '[]'::jsonb END
      ) AS l(value)`;
    return rows.map((r) => r.name).filter((n) => LessonMarks.NAME.test(n));
  }

  /** 대화 회차(request_id) 아래가 따른 교훈의 이름과 글: 검토자가 줄마다 도움 · 해로움을 적을 수 있게 싣는다 */
  async followedInTurn(
    spaceId: string,
    requestId: string,
  ): Promise<{ name: string; body: string }[]> {
    const [root] = await this.sql<{ id: string }[]>`
      SELECT id FROM task.tasks WHERE space_id = ${spaceId} AND request_id = ${requestId}`;
    const names = root ? await this.followedIn(spaceId, root.id) : [];
    if (names.length === 0) return [];
    return this.sql<{ name: string; body: string }[]>`
      SELECT skill || '/L' || seq AS name, body FROM task.skill_lessons
      WHERE space_id = ${spaceId} AND (skill || '/L' || seq) = ANY(${names}::text[])
      ORDER BY skill, seq`;
  }

  /**
   * 근거 하나로 교훈들을 센다: 이름 → helpful · harmful. 공간에 있는 줄만, 같은 근거는 한 번.
   * 해로움이 많아진 AI의 쓰는 줄은 내린다 (관리자가 쓴 줄은 두고 화면에 보인다). 새로 센 수를 돌려준다
   */
  async mark(
    spaceId: string,
    source: string,
    marks: ReadonlyMap<string, string>,
    taskId: string | null,
  ): Promise<number> {
    let counted = 0;
    for (const [name, mark] of marks) {
      const found = LessonMarks.parse(name);
      if (!found) continue;
      const rows = await this.sql<{ lesson_id: string }[]>`
        INSERT INTO task.skill_lesson_marks (space_id, lesson_id, source, mark, task_id)
        SELECT l.space_id, l.id, ${source}, ${mark}, ${taskId}
        FROM task.skill_lessons l
        WHERE l.space_id = ${spaceId} AND l.skill = ${found.skill} AND l.seq = ${found.seq}
        ON CONFLICT (lesson_id, source) DO NOTHING
        RETURNING lesson_id`;
      const lessonId = rows[0]?.lesson_id;
      if (lessonId === undefined) continue;
      if (mark === LessonMarks.HELPFUL)
        await this.sql`UPDATE task.skill_lessons SET helpful = helpful + 1 WHERE id = ${lessonId}`;
      else
        await this.sql`UPDATE task.skill_lessons SET harmful = harmful + 1 WHERE id = ${lessonId}`;
      if (mark === LessonMarks.HARMFUL)
        await this.sql`
          UPDATE task.skill_lessons SET status = 'retired', retired_at = now(), updated_at = now()
          WHERE id = ${lessonId} AND status <> 'retired' AND written_by = 'ai'
            AND harmful >= ${LessonLines.HARM_RETIRE} AND harmful > helpful`;
      counted += 1;
    }
    return counted;
  }
}
