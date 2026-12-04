import { TableRepository } from '../../platform';
import { SkillLessonRepository } from '../skill-lesson/skill-lesson.repository';
import { skillRevisions, skills } from '../task.schema';
import type { SkillRevisionRow, SkillRow } from '../task.tables';
import { Skill } from './skill';
import type { SkillFiles } from './skill-files';
import { SkillPackage } from './skill-package';
import { SkillPilot } from './skill-pilot.policy';
import { SkillTrial } from './skill-trial.policy';

// task.skills ↔ Skill. 판(task.skill_revisions)은 saveParts로 함께 넣는다 (추가만).
export class SkillRepository extends TableRepository<SkillRow, Skill> {
  protected readonly table = skills;
  protected readonly noun = '스킬';

  protected toEntity(row: SkillRow): Skill {
    return Skill.restore(row);
  }

  /**
   * 이름으로 잠근다. 콘솔 판이 아직 없으면 null.
   * 줄이 없을 수도 있어 먼저 공간 · 이름으로 advisory 잠금을 건다: 동시에 처음 고치는 둘이 줄을 하나씩 만들지 않게
   */
  async lockByName(spaceId: string, name: string): Promise<Skill | null> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`task.skill:${spaceId}:${name}`}, 0))`;
    return this.findOne({ space_id: spaceId, name }, { lock: true });
  }

  /** 내린 스킬인가 (2026-11-28: 에이전트의 스킬 목록 · use_skill에서 빠진다) */
  async retiredName(spaceId: string, name: string): Promise<boolean> {
    return (await this.findOne({ space_id: spaceId, name }))?.retired ?? false;
  }

  /** 지금 쓰는 콘솔 판 (러너에게 실을 때). 저장소 판을 쓰면 null */
  async activeRevision(spaceId: string, name: string): Promise<SkillRevisionRow | null> {
    const [row] = await this.sql<SkillRevisionRow[]>`
      SELECT r.* FROM task.skills s
      JOIN task.skill_revisions r ON r.skill_id = s.id AND r.revision = s.active_revision
      WHERE s.space_id = ${spaceId} AND s.name = ${name}`;
    return row ?? null;
  }

  /**
   * 러너 스킬의 지금 판: 주인이 콘솔에서 고친 판이 있으면 그것, 없으면 저장소 판(repo, 서버 이미지의 skills/).
   * 일을 빌려 줄 때 일의 스킬(러너가 CLI에 깐다)과 지시문 틀(moida-runner, 러너가 채운다)이 같은 길로 간다.
   * 쓰는 교훈(task.skill_lessons)을 SKILL.md의 "## 교훈"에 얹는다 (Moida 2 S4c, 해시는 저장된 판 그대로)
   */
  async current(
    spaceId: string,
    name: string,
    repo: SkillFiles | null,
    /** 이 일의 판 고르기 (Moda 2 S4c 시범): 시범 판을 받을 일이면 시범 판 (pilotFor) */
    taskId: string | null = null,
  ): Promise<SkillPackage | null> {
    const pilot = taskId === null ? null : await this.pilotFor(spaceId, name, taskId);
    const picked = SkillPackage.pick(
      name,
      pilot ?? (await this.activeRevision(spaceId, name)),
      repo,
    );
    if (picked === null) return null;
    return picked.withLessons(await new SkillLessonRepository(this.sql).forSkill(spaceId, name));
  }

  /** 콘솔 판 하나 (설정 견주기의 지시문 틀 버전, P7). 없으면 null */
  async revisionOf(
    spaceId: string,
    name: string,
    revision: number,
  ): Promise<SkillRevisionRow | null> {
    const [row] = await this.sql<SkillRevisionRow[]>`
      SELECT r.* FROM task.skills s
      JOIN task.skill_revisions r ON r.skill_id = s.id AND r.revision = ${revision}
      WHERE s.space_id = ${spaceId} AND s.name = ${name}`;
    return row ?? null;
  }

  /** 정한 콘솔 판의 묶음 (설정 견주기로 도는 일의 지시문 틀, 교훈을 얹는다). 판이 없으면 null */
  async packageAt(spaceId: string, name: string, revision: number): Promise<SkillPackage | null> {
    const row = await this.revisionOf(spaceId, name, revision);
    if (row === null) return null;
    const picked = SkillPackage.pick(name, row, null);
    return (
      picked?.withLessons(await new SkillLessonRepository(this.sql).forSkill(spaceId, name)) ?? null
    );
  }

  /**
   * 이 일이 받을 시범 판. 나눠 쓰기(share)면 시범 몫(SkillPilot.inPilot)의 일, 골든 비교(trial, 5.2의 5)면
   * 그 제안의 새 판 쪽으로 돌리는 골든 일(payload.skillTrial). 아니면 null
   */
  private async pilotFor(
    spaceId: string,
    name: string,
    taskId: string,
  ): Promise<SkillRevisionRow | null> {
    const [pilot] = await this.sql<SkillRevisionRow[]>`
      SELECT r.* FROM task.skills s
      JOIN task.skill_revisions r ON r.skill_id = s.id AND r.revision = s.pilot_revision
      WHERE s.space_id = ${spaceId} AND s.name = ${name}
        AND ((s.pilot_phase = 'share' AND ${SkillPilot.inPilot(taskId)}::boolean)
          OR EXISTS (
            SELECT 1 FROM task.tasks t
            WHERE t.space_id = s.space_id AND t.id = ${taskId}
              AND t.payload->'skillTrial'->>'draftId' = s.pilot_draft_id::text
              AND t.payload->'skillTrial'->>'arm' = ${SkillTrial.NEW}))`;
    return pilot ?? null;
  }

  /** 공간의 시범 중인 스킬 (시범 판정) */
  piloting(spaceId: string): Promise<SkillRow[]> {
    return this.sql<SkillRow[]>`
      SELECT * FROM task.skills WHERE space_id = ${spaceId} AND pilot_revision IS NOT NULL`;
  }

  protected override async saveParts(skill: Skill): Promise<void> {
    const revision = skill.addedRevision;
    if (revision) await this.insertRows(skillRevisions, revision);
  }
}
