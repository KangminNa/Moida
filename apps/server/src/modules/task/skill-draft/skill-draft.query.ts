import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database } from '../../platform';
import { AgentRoles } from '../agent/agent-roles';
import { RepoSkillGateway } from '../skill/repo-skill.gateway';
import { SkillPilot } from '../skill/skill-pilot.policy';
import { TaskScore } from '../task/task-score.policy';
import { SkillDraft } from './skill-draft';
import { SkillDraftItemView, type SkillDraftListRow, SkillDraftListView } from './skill-draft.view';
import { SkillRisks } from './skill-risk.policy';

// 스킬 메뉴의 제안 목록 (관리자만, 2026-11-28): 기다리는 제안 모두와 최근에 정한 것. 줄마다 그 일이 끝났는지 ·
// 관리자의 수정 요청 · 반려 없이 끝났는지(확인을 통과한 방법), 서버 검사의 주의, 제안한 뒤 그 스킬이 바뀌었는지,
// 시범 없이 관리자가 정해야 하는 까닭 (Moda 2 S4c, SkillPilot.ownerNeeded). 시범 중인 제안은 기다리는 쪽에 싣는다
@Injectable()
export class SkillDraftQuery extends BaseQuery {
  /** 정한 제안은 최근 이만큼만 */
  private static readonly DECIDED_MAX = 20;

  constructor(
    db: Database,
    private readonly repo: RepoSkillGateway,
  ) {
    super(db);
  }

  async list(actor: Actor): Promise<SkillDraftListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const rows = await this.sql<SkillDraftListRow[]>`
      WITH picked AS (
        (SELECT * FROM task.skill_drafts WHERE space_id = ${spaceId} AND status IN ('open', 'piloting'))
        UNION ALL
        (SELECT * FROM task.skill_drafts WHERE space_id = ${spaceId} AND status IN ('adopted', 'dismissed')
         ORDER BY decided_at DESC LIMIT ${SkillDraftQuery.DECIDED_MAX})
      )
      SELECT d.*, t.title AS task_title, t.status AS task_status,
        g.name AS agent_name, g.preset AS agent_role, r.hash AS active_hash, r.note AS active_note,
        ${TaskScore.sentBack(this.sql, 'd.task_id')} AS sent_back
      FROM picked d
      LEFT JOIN task.tasks t ON t.id = d.task_id
      LEFT JOIN task.agents g ON g.id = d.agent_id
      LEFT JOIN task.skills s ON s.space_id = d.space_id AND s.name = d.name
      LEFT JOIN task.skill_revisions r ON r.skill_id = s.id AND r.revision = s.active_revision
      ORDER BY (d.status IN ('open', 'piloting')) DESC, d.created_at DESC`;
    return new SkillDraftListView(
      { share: SkillPilot.SHARE, daysMax: SkillPilot.DAYS_MAX },
      rows.map((r) => {
        const now = r.active_hash ?? this.repo.get(r.name)?.hash ?? null;
        const warnings = SkillRisks.warnings(r.body ?? '');
        const ownerWrote =
          r.active_note !== null && !r.active_note.startsWith(SkillDraft.AGENT_NOTE);
        return new SkillDraftItemView(
          r,
          warnings,
          r.status === 'open' && now !== r.base_hash,
          AgentRoles.find(r.agent_role)?.name ?? null,
          SkillPilot.ownerNeeded({
            writes: r.action === SkillDraft.WRITE,
            warnings,
            sourceUrl: r.source_url,
            ownerWrote,
          }),
        );
      }),
    );
  }
}
