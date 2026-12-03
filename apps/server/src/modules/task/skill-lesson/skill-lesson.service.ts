import { Injectable } from '@nestjs/common';
import {
  type Actor,
  AgentActor,
  Conflict,
  Database,
  EntityService,
  Forbidden,
  RuleViolation,
  type Sql,
  SystemActor,
} from '../../platform';
import { RepoSkillGateway } from '../skill/repo-skill.gateway';
import { SkillRepository } from '../skill/skill.repository';
import { TaskRepository } from '../task/task.repository';
import { LessonMarks } from './lesson-marks.policy';
import { SkillLesson } from './skill-lesson';
import type { LessonStatusInput, ProposeLessonInput, WriteLessonInput } from './skill-lesson.input';
import { SkillLessonQuery } from './skill-lesson.query';
import { SkillLessonRepository } from './skill-lesson.repository';

// 스킬 교훈 쓰기 (Moda 2 S4c, docs/운영.md 5.1 · 5.2의 4 · 5.4). 배운 규칙(설정 바꾸기 rule, 승인)을 스킬의 교훈 줄로 바꿨다:
//   에이전트의 propose_lesson: 같은 교훈이 있으면 한 번 더 세고(seen 2면 쓰는 줄), 없으면 후보 한 줄. replaces는 AI가 쓴 줄을 내리고
//     새 줄을 가리킨다 (고치기 · 합치기, 원칙 2: 옛 글은 남는다). 교훈 줄은 지시문에 얹는 참고라 승인 없이 쌓고 화면 · 알림에 보인다 (D16)
//   관리자의 콘솔: 바로 쓰는 줄 쓰기 · 내리기 · 되살리기 (사람이 정한 것, AI는 그 줄을 바꾸지 못한다)
//   관리자의 수정 요청: 그 일과 아래가 따른 교훈마다 해로움 (SkillLessonHandler). 도움은 판정을 남기는 VerdictService가 센다
@Injectable()
export class SkillLessonService extends EntityService<SkillLesson> {
  /** 일 하나에서 내는 교훈 수 */
  static readonly PER_TASK_MAX = 5;

  constructor(
    db: Database,
    private readonly repo: RepoSkillGateway,
    private readonly lessons: SkillLessonQuery,
  ) {
    super(db);
  }

  protected store(tx: Sql): SkillLessonRepository {
    return new SkillLessonRepository(tx);
  }

  /** 에이전트가 맡은 열린 일에서 교훈을 낸다. 돌려주는 것: 그 줄과 같은 교훈을 한 번 더 센 것인지 */
  async propose(
    actor: Actor,
    req: ProposeLessonInput,
  ): Promise<{ lesson: SkillLesson; merged: boolean }> {
    if (!(actor instanceof AgentActor) || !actor.spaceId) throw new Forbidden('agent');
    const { spaceId, agentId, taskId } = actor;
    const now = new Date();
    return this.transaction(async (tx) => {
      const task = await new TaskRepository(tx).lock(spaceId, taskId);
      if (task.agentId !== agentId) throw new Forbidden('agent', '맡은 일에서만 내요');
      if (!task.open) throw new Conflict('끝난 일이에요');
      const skill = await new SkillRepository(tx).current(
        spaceId,
        req.skill,
        this.repo.get(req.skill),
      );
      if (skill === null) throw new RuleViolation(`없는 스킬이에요: ${req.skill}`);
      const repo = new SkillLessonRepository(tx);
      const body = SkillLesson.clean(req.body);
      const live = await repo.liveLocked(spaceId, req.skill);
      const same = live.find((l) => l.sameAs(body));
      if (same && req.replaces.length === 0) {
        if (!same.cameFrom(taskId)) {
          same.seenAgain(now);
          await repo.save(same);
        }
        return { lesson: same, merged: true };
      }
      if ((await repo.countFrom(spaceId, taskId)) >= SkillLessonService.PER_TASK_MAX)
        throw new RuleViolation(`일 하나에 교훈은 ${SkillLessonService.PER_TASK_MAX}개까지예요`);
      const old: SkillLesson[] = [];
      for (const name of req.replaces) {
        const found = await repo.lockByName(spaceId, name);
        if (!found || found.skill !== req.skill)
          throw new RuleViolation(`이 스킬의 교훈이 아니에요: ${name}`);
        found.assertAgentMay();
        old.push(found);
      }
      const made = SkillLesson.open(
        {
          spaceId,
          skill: req.skill,
          seq: await repo.nextSeq(spaceId, req.skill),
          body,
          sourceTaskId: taskId,
          byOwner: false,
        },
        now,
      );
      await repo.save(made);
      for (const l of old) {
        l.changeStatus(SkillLesson.RETIRED, now, made.id);
        await repo.save(l);
      }
      return { lesson: made, merged: false };
    });
  }

  /** 관리자가 쓴다: 바로 쓰는 줄 */
  async write(actor: Actor, req: WriteLessonInput): Promise<SkillLesson> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const now = new Date();
    return this.transaction(async (tx) => {
      const skill = await new SkillRepository(tx).current(
        spaceId,
        req.skill,
        this.repo.get(req.skill),
      );
      if (skill === null) throw new RuleViolation(`없는 스킬이에요: ${req.skill}`);
      const repo = new SkillLessonRepository(tx);
      const made = SkillLesson.open(
        {
          spaceId,
          skill: req.skill,
          seq: await repo.nextSeq(spaceId, req.skill),
          body: req.body,
          sourceTaskId: null,
          byOwner: true,
        },
        now,
      );
      await repo.save(made);
      return made;
    });
  }

  /** 관리자가 내리거나 되살린다. 본 version이 지금과 다르면 409 */
  setStatus(actor: Actor, req: LessonStatusInput): Promise<SkillLesson> {
    return this.changeAsOwner(actor, req, (l) => l.changeStatus(req.status, new Date()));
  }

  /**
   * 관리자가 사람으로서 수정 요청했다: 그 일(과 아래 하위 작업)이 따른 교훈마다 해로움 하나. 결재마다 한 번.
   * 새로 센 수를 돌려준다
   */
  async harm(actor: Actor, spaceId: string, approvalId: string): Promise<number> {
    if (!(actor instanceof SystemActor)) throw new Forbidden('system');
    const taskId = await this.lessons.revisedTask(actor, spaceId, approvalId);
    if (taskId === null) return 0;
    return this.transaction(async (tx) => {
      const repo = new SkillLessonRepository(tx);
      const followed = await repo.followedIn(spaceId, taskId);
      const marks = new Map(followed.map((name) => [name, LessonMarks.HARMFUL]));
      return repo.mark(spaceId, LessonMarks.approvalSource(approvalId), marks, taskId);
    });
  }
}
