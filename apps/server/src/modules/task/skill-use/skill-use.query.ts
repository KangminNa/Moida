import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, Database, Forbidden } from '../../platform';
import { AgentRoles } from '../agent/agent-roles';
import { PromptTemplates } from '../skill/prompt-templates';
import { RepoSkillGateway } from '../skill/repo-skill.gateway';
import {
  type SkillCandidate,
  SkillGrowthView,
  type SkillRoleScoreRow,
  SkillRoleView,
  SkillVersionScoreView,
} from '../skill/skill.view';
import { SkillFiles } from '../skill/skill-files';
import type { JobSkillChoice } from '../task/job.view';
import { TaskScore } from '../task/task-score.policy';
import { SkillChoices } from './skill-choice.policy';

/** 콘솔 줄과 지금 쓰는 콘솔 판의 파일 */
interface ConsoleSkillRow {
  name: string;
  retired_at: Date | null;
  files: unknown;
}

// 역할마다 스킬을 키우는 읽기 (2026-11-28): 에이전트가 고를 수 있는 스킬(저장소 판 위에 콘솔 판, 지시문 틀 빼고)과
// 스킬 × 역할 × 버전의 점수. 점수의 일은 일 종류의 기본 스킬로 돈 일(task_runs의 처음 실행)과 use_skill로 고른 일(skill_uses)이고,
// 기준은 재기 하나(TaskScore)다: 최근 기간 · 관리자의 수정 요청 · 반려 없이 끝낸 일이 한 번에 통과
@Injectable()
export class SkillUseQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly repo: RepoSkillGateway,
  ) {
    super(db);
  }

  /** 일을 빌려 줄 때 에이전트의 지시문에 실을 "쓸 수 있는 스킬" (일 종류의 기본 스킬은 이미 실려 뺀다) */
  async forJob(
    actor: Actor,
    spaceId: string,
    role: string | null,
    kindSkill: string | null,
  ): Promise<JobSkillChoice[]> {
    actor.assertCan(Actor.RUN);
    const [candidates, rows] = await Promise.all([
      this.candidates(spaceId),
      this.scores(spaceId, { role: role ?? undefined }),
    ]);
    const skip = kindSkill === null ? [PromptTemplates.SKILL] : [PromptTemplates.SKILL, kindSkill];
    return SkillChoices.pick(candidates, role, role === null ? [] : rows, skip);
  }

  /** 새 스킬을 받을 수 없는 역할 (D19: 역할마다 SkillChoices.ROLE_MAX개). 제안하는 에이전트가 부른다 */
  async fullRoles(actor: Actor, spaceId: string, roles: readonly string[]): Promise<string[]> {
    if (actor.spaceId !== null && actor.spaceId !== spaceId) throw new Forbidden('space');
    if (roles.length === 0) return [];
    return SkillChoices.fullRoles(await this.candidates(spaceId), roles);
  }

  /** 에이전트 화면의 역할 하나: 그 역할을 키우는 스킬과 버전마다의 점수 (성장 기록, 관리자만) */
  async role(actor: Actor, role: string): Promise<SkillRoleView> {
    actor.assertOwner();
    const def = AgentRoles.find(role);
    const spaceId = actor.requireSpace();
    const [candidates, rows] = await Promise.all([
      this.candidates(spaceId),
      def ? this.scores(spaceId, { role }) : Promise.resolve([]),
    ]);
    const totals = SkillChoices.totals(rows);
    const empty = { tasks: 0, done: 0, failed: 0, first_pass: 0 };
    const skills = def
      ? candidates
          .filter((c) => c.name !== PromptTemplates.SKILL && SkillChoices.grows(c, role))
          .map(
            (c) =>
              new SkillGrowthView(
                c,
                SkillChoices.line(totals.get(c.name) ?? empty),
                SkillUseQuery.versions(rows.filter((r) => r.skill === c.name)),
              ),
          )
      : [];
    return new SkillRoleView(role, def?.name ?? null, skills, {
      days: TaskScore.DAYS,
      minFinished: TaskScore.MIN_FINISHED,
    });
  }

  /** 스킬 하나의 역할마다 · 버전마다 점수 (스킬 메뉴) */
  async ofSkill(actor: Actor, spaceId: string, skill: string): Promise<SkillVersionScoreView[]> {
    SkillUseQuery.assertSpace(actor, spaceId);
    return SkillUseQuery.versions(await this.scores(spaceId, { skill }));
  }

  /** 스킬 점검 (역할마다 키우기): 그 역할의 스킬과 점수 */
  async forReview(
    actor: Actor,
    spaceId: string,
    role: string,
  ): Promise<{ candidates: SkillCandidate[]; rows: SkillRoleScoreRow[] }> {
    SkillUseQuery.assertSpace(actor, spaceId);
    const [candidates, rows] = await Promise.all([
      this.candidates(spaceId),
      this.scores(spaceId, { role }),
    ]);
    return { candidates: candidates.filter((c) => c.name !== PromptTemplates.SKILL), rows };
  }

  /** 스킬 하나의 역할 × 버전마다 수 (시범 판정, 서버 자신만) */
  async rowsOf(actor: Actor, spaceId: string, skill: string): Promise<SkillRoleScoreRow[]> {
    SkillUseQuery.assertSpace(actor, spaceId);
    return this.scores(spaceId, { skill });
  }

  /** 저장소의 러너 스킬 위에 콘솔 판을 얹은 지금 판들 (이름순). 콘솔에만 있는 것은 에이전트가 만든 스킬 */
  private async candidates(spaceId: string): Promise<SkillCandidate[]> {
    const rows = await this.sql<ConsoleSkillRow[]>`
      SELECT s.name, s.retired_at, r.files FROM task.skills s
      LEFT JOIN task.skill_revisions r ON r.skill_id = s.id AND r.revision = s.active_revision
      WHERE s.space_id = ${spaceId}`;
    const byName = new Map(rows.map((r) => [r.name, r]));
    const names = [...new Set([...this.repo.all().keys(), ...byName.keys()])].sort();
    return names.flatMap((name) => {
      const row = byName.get(name);
      const files = row?.files
        ? SkillFiles.trusted(row.files as Record<string, string>)
        : this.repo.get(name);
      if (!files) return [];
      return [
        {
          name,
          description: files.description,
          roles: files.roles,
          retired: (row?.retired_at ?? null) !== null,
        },
      ];
    });
  }

  /**
   * 스킬 × 역할 × 버전의 수. 일 하나는 그 일이 쓴 스킬마다 한 번 (기본 스킬은 처음 실행의 버전, 고른 스킬은 고른 버전).
   * 2026-11-28 이름 cairn → moida 전의 실행은 옛 이름이라 moida-로 읽는다
   */
  private scores(
    spaceId: string,
    filter: { skill?: string; role?: string },
  ): Promise<SkillRoleScoreRow[]> {
    const since = TaskScore.since(new Date());
    return this.sql<SkillRoleScoreRow[]>`
      WITH used AS (
        (SELECT DISTINCT ON (r.task_id) r.task_id, regexp_replace(r.skill, '^cairn-', 'moida-') AS skill,
          r.skill_source AS source, r.skill_revision AS revision, r.skill_hash AS hash
         FROM task.task_runs r
         WHERE r.space_id = ${spaceId} AND r.skill IS NOT NULL AND r.started_at >= ${since}
         ORDER BY r.task_id, r.seq)
        UNION
        SELECT u.task_id, u.skill, u.source, u.revision, u.hash
        FROM task.skill_uses u WHERE u.space_id = ${spaceId} AND u.created_at >= ${since}
      ), per_task AS (
        SELECT used.*, t.status, g.preset AS role,
          ${TaskScore.sentBack(this.sql, 'used.task_id')} AS sent_back
        FROM used JOIN task.tasks t ON t.id = used.task_id AND ${TaskScore.real(this.sql, 't')}
        LEFT JOIN task.agents g ON g.id = t.agent_id
      )
      SELECT skill, role, source, revision, hash,
        count(*)::int AS tasks,
        count(*) FILTER (WHERE status = 'done')::int AS done,
        count(*) FILTER (WHERE status = 'failed')::int AS failed,
        count(*) FILTER (WHERE status = 'done' AND sent_back = 0)::int AS first_pass
      FROM per_task
      WHERE (${filter.skill ?? null}::text IS NULL OR skill = ${filter.skill ?? null}::text)
        AND (${filter.role ?? null}::text IS NULL OR role = ${filter.role ?? null}::text)
      GROUP BY skill, role, source, revision, hash
      ORDER BY skill, role NULLS LAST, revision NULLS FIRST`;
  }

  private static versions(rows: readonly SkillRoleScoreRow[]): SkillVersionScoreView[] {
    return rows.map(
      (r) =>
        new SkillVersionScoreView(r, SkillChoices.line(r), AgentRoles.find(r.role)?.name ?? null),
    );
  }

  private static assertSpace(actor: Actor, spaceId: string): void {
    if (actor.spaceId !== null && actor.spaceId !== spaceId) throw new Forbidden('space');
  }
}
