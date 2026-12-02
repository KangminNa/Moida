import { Injectable } from '@nestjs/common';
import {
  Actor,
  AgentActor,
  Conflict,
  Database,
  EntityService,
  Forbidden,
  RuleViolation,
  type Sql,
  type VersionInput,
} from '../../platform';
import { RepoSkillGateway } from '../skill/repo-skill.gateway';
import { Skill } from '../skill/skill';
import { SkillRepository } from '../skill/skill.repository';
import { SkillFiles } from '../skill/skill-files';
import { TaskRepository } from '../task/task.repository';
import { SkillDraft } from './skill-draft';
import type { ProposeSkillInput } from './skill-draft.input';
import { SkillDraftRepository } from './skill-draft.repository';

// 에이전트가 스킬을 키운다 (2026-11-28 역할마다 스킬을 키운다): 에이전트가 MCP propose_skill로 새 스킬 · 새 버전 · 내리기를 제안하고,
// 관리자가 그 일이 끝난 뒤 스킬 메뉴에서 받아들여야 바뀐다 (원칙 3 · 7, Voyager의 "확인을 통과한 것만"). 결재(approvals)로 올리지
// 않는 것은 결재가 작업을 기다리게 해서다: 스킬 제안이 에이전트의 일을 멈추지 않게 한다.
// 같은 모듈의 여러 묶음 (객체설계 4장): 받아들이기는 스킬 묶음(Skill)을 함께 쓴다. 잠그는 순서는 제안 → 스킬
@Injectable()
export class SkillDraftService extends EntityService<SkillDraft> {
  constructor(
    db: Database,
    private readonly repo: RepoSkillGateway,
  ) {
    super(db);
  }

  protected store(tx: Sql): SkillDraftRepository {
    return new SkillDraftRepository(tx);
  }

  /** 제안한다. 같은 request_id는 처음 제안, 일 하나에 SkillDraft.PER_TASK_MAX개까지 */
  async propose(actor: Actor, req: ProposeSkillInput): Promise<SkillDraft> {
    if (!(actor instanceof AgentActor) || !actor.spaceId) throw new Forbidden(Actor.AGENT);
    const { spaceId, agentId, taskId } = actor;
    return this.transaction(async (tx) => {
      const drafts = new SkillDraftRepository(tx);
      const earlier = await drafts.sameRequest(taskId, req.fields.requestId);
      if (earlier) return earlier;
      const task = await new TaskRepository(tx).lock(spaceId, taskId);
      if (task.agentId !== agentId) throw new Forbidden(Actor.AGENT, '맡은 일에서만 제안해요');
      if (!task.open) throw new Conflict('끝난 일이에요');
      if ((await drafts.countFor(taskId)) >= SkillDraft.PER_TASK_MAX)
        throw new RuleViolation(`일 하나에 스킬 제안은 ${SkillDraft.PER_TASK_MAX}개까지예요`);
      const name = req.fields.name;
      const current = await new SkillRepository(tx).current(spaceId, name, this.repo.get(name));
      const draft = SkillDraft.open(
        spaceId,
        taskId,
        agentId,
        req.fields,
        current?.hash ?? null,
        new Date(),
      );
      if (draft.writes) draft.files(current?.files ?? null);
      await drafts.save(draft);
      return draft;
    });
  }

  /**
   * 받아들인다 (관리자만): 그 일이 끝났고(done) 제안한 뒤 그 스킬이 바뀌지 않았을 때만.
   * write면 새 콘솔 버전을 쌓아 바로 쓰고(내린 스킬이면 되살린다), retire면 내린다
   */
  async adopt(actor: Actor, req: VersionInput): Promise<SkillDraft> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const now = new Date();
    return this.transaction(async (tx) => {
      const drafts = new SkillDraftRepository(tx);
      const draft = await drafts.lock(spaceId, req.id);
      draft.assertVersion(req.version);
      if ((await drafts.taskStatus(draft.taskId)) !== 'done')
        throw new RuleViolation('제안한 일이 끝난 뒤에 받아들여요 (확인을 통과한 방법만)');
      const skills = new SkillRepository(tx);
      const found = await skills.lockByName(spaceId, draft.name);
      const repoFiles = this.repo.get(draft.name);
      const active = await skills.activeRevision(spaceId, draft.name);
      const current = active
        ? SkillFiles.trusted(active.files as Record<string, string>)
        : repoFiles;
      if ((current?.hash ?? null) !== draft.baseHash)
        throw new Conflict('제안한 뒤 이 스킬이 바뀌었어요. 버리고 다시 제안받아 주세요');
      const skill = found ?? Skill.open(spaceId, draft.name, now);
      if (draft.writes) {
        skill.addRevision(draft.files(current), repoFiles, draft.adoptNote, now);
        skill.setRetired(false, now);
      } else skill.setRetired(true, now);
      await skills.save(skill);
      draft.adopt(draft.writes ? skill.activeRevision : null, now);
      await drafts.save(draft);
      return draft;
    });
  }

  /** 버린다 (관리자만) */
  dismiss(actor: Actor, req: VersionInput): Promise<SkillDraft> {
    return this.changeAsOwner(actor, req, (draft) => draft.dismiss(new Date()));
  }
}
