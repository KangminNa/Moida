import { Injectable } from '@nestjs/common';
import {
  Actor,
  AgentActor,
  BaseService,
  Conflict,
  Database,
  Forbidden,
  NotFound,
} from '../../platform';
import { PromptTemplates } from '../skill/prompt-templates';
import { RepoSkillGateway } from '../skill/repo-skill.gateway';
import { SkillRepository } from '../skill/skill.repository';
import { TaskRepository } from '../task/task.repository';
import { SkillUse } from './skill-use';
import type { UseSkillInput } from './skill-use.input';
import { SkillUseRepository } from './skill-use.repository';
import { SkillUsedView } from './skill-use.view';

// 에이전트가 스킬을 고른다 (MCP use_skill, 작업 토큰, 2026-11-28 역할마다 스킬을 키운다): 지금 판(콘솔 판이 있으면 그것)을 주고
// 그 일이 그 스킬을 골랐다고 남긴다 (같은 일 · 같은 스킬은 한 번). 지시문 틀(moida-runner)과 내린 스킬은 주지 않는다.
// 스킬은 AI에게 주는 지시일 뿐이라 권한 · 결재 · 격리를 넓히지 못한다 (Skill)
@Injectable()
export class SkillUseService extends BaseService {
  constructor(
    db: Database,
    private readonly repo: RepoSkillGateway,
  ) {
    super(db);
  }

  async use(actor: Actor, req: UseSkillInput): Promise<SkillUsedView> {
    if (!(actor instanceof AgentActor) || !actor.spaceId) throw new Forbidden(Actor.AGENT);
    const { spaceId, agentId, taskId } = actor;
    if (req.name === PromptTemplates.SKILL) throw new NotFound(`없는 스킬이에요: ${req.name}`);
    return this.transaction(async (tx) => {
      const task = await new TaskRepository(tx).load(spaceId, taskId);
      if (task.agentId !== agentId) throw new Forbidden(Actor.AGENT, '맡은 일에서만 스킬을 골라요');
      if (!task.open) throw new Conflict('끝난 일이에요');
      const skills = new SkillRepository(tx);
      if (await skills.retiredName(spaceId, req.name))
        throw new NotFound(`내린 스킬이에요: ${req.name}`);
      const current = await skills.current(spaceId, req.name, this.repo.get(req.name), taskId);
      if (!current) throw new NotFound(`없는 스킬이에요: ${req.name}`);
      const uses = new SkillUseRepository(tx);
      if (!(await uses.recorded(taskId, req.name)))
        await uses.save(SkillUse.record(spaceId, taskId, agentId, current, new Date()));
      return new SkillUsedView(
        current.name,
        current.source,
        current.revision,
        current.hash,
        current.files.toRecord(),
      );
    });
  }
}
