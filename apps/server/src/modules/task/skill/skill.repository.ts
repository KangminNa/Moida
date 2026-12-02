import { TableRepository } from '../../platform';
import { skillRevisions, skills } from '../task.schema';
import type { SkillRevisionRow, SkillRow } from '../task.tables';
import { Skill } from './skill';
import type { SkillFiles } from './skill-files';
import { SkillPackage } from './skill-package';
import { SkillPilot } from './skill-pilot.policy';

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
   * 일을 빌려 줄 때 일의 스킬(러너가 CLI에 깐다)과 지시문 틀(moida-runner, 러너가 채운다)이 같은 길로 간다
   */
  async current(
    spaceId: string,
    name: string,
    repo: SkillFiles | null,
    /** 이 일의 판 고르기 (Moda 2 S4c 시범): 시범 중이고 이 일이 시범 몫(SkillPilot.inPilot)이면 시범 판 */
    taskId: string | null = null,
  ): Promise<SkillPackage | null> {
    if (taskId !== null && SkillPilot.inPilot(taskId)) {
      const [pilot] = await this.sql<SkillRevisionRow[]>`
        SELECT r.* FROM task.skills s
        JOIN task.skill_revisions r ON r.skill_id = s.id AND r.revision = s.pilot_revision
        WHERE s.space_id = ${spaceId} AND s.name = ${name}`;
      if (pilot) return SkillPackage.pick(name, pilot, repo);
    }
    return SkillPackage.pick(name, await this.activeRevision(spaceId, name), repo);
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
