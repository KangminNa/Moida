import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Database,
  Forbidden,
  NoticeKind,
  Notices,
  SystemActor,
} from '../../platform';
import { GoldenRuns } from '../golden/golden.policy';
import { GoldenQuery } from '../golden/golden.query';
import { SkillRepository } from '../skill/skill.repository';
import { SkillTrial } from '../skill/skill-trial.policy';
import { CreateTaskInput } from '../task/task.input';
import { TaskService } from '../task/task.service';
import type { GoldenTaskRow } from '../task.tables';
import { TaskNotices } from '../task-notices';
import { SkillDraftRepository } from './skill-draft.repository';

// 시범 전 골든 비교 (Moda 2 S4c, docs/운영.md 5.2의 5, 규칙은 SkillTrial): 시험을 지난 있는 스킬의 새 판을 그 역할의 고른 골든 과제로
// 새 판 · 지금 판 K번씩 돌리고(open), 모든 일이 정해지면(settle, GoldenHandler가 골든 일이 끝날 때마다 부른다) pass^k를 견줘
// 나눠 쓰기로 넘기거나 되돌린다. 잠그는 순서는 스킬 → 제안 (SkillPilotService와 같다). 두 번 불려도 같다
@Injectable()
export class SkillTrialService extends BaseService {
  constructor(
    db: Database,
    private readonly golden: GoldenQuery,
    private readonly tasks: TaskService,
  ) {
    super(db);
  }

  /** 견줄 고른 골든 과제 (그 스킬을 키우는 역할의 것) */
  goldensFor(actor: Actor, spaceId: string, roles: readonly string[]): Promise<GoldenTaskRow[]> {
    return this.golden.forRoles(actor, spaceId, roles, SkillTrial.GOLDENS_MAX);
  }

  /** 견주기를 연다: 과제마다 두 판 K번씩 (새 판 쪽은 payload.skillTrial로 시범 판을 받는다) */
  async open(
    actor: Actor,
    spaceId: string,
    draftId: string,
    skill: string,
    goldens: readonly GoldenTaskRow[],
  ): Promise<void> {
    if (!(actor instanceof SystemActor)) throw new Forbidden('system');
    for (const arm of [SkillTrial.NEW, SkillTrial.NOW]) {
      const batch = SkillTrial.batch(draftId, arm);
      for (const golden of goldens)
        for (let k = 1; k <= GoldenRuns.K; k++)
          await this.tasks.request(
            actor,
            spaceId,
            CreateTaskInput.from({
              requestId: GoldenRuns.runId(golden.id, batch, k),
              agentId: golden.agent_id,
              title: `스킬 비교 ${skill} (${arm}): ${golden.title}`.slice(0, 200),
              instruction: golden.instruction,
              priority: GoldenRuns.PRIORITY,
              payload: {
                golden: { id: golden.id, batch, k },
                skillTrial: { draftId, arm, skill },
              },
            }),
          );
    }
  }

  /** 골든 일 하나가 끝났다: 견주기의 일이면 판정해 나눠 쓰기로 넘기거나 되돌린다 */
  async settle(actor: Actor, spaceId: string, requestId: string): Promise<void> {
    if (!(actor instanceof SystemActor)) throw new Forbidden('system');
    const trial = SkillTrial.parse(SkillTrial.batchOf(requestId));
    if (trial === null) return;
    const decision = SkillTrial.decide(
      await this.golden.trialRuns(actor, spaceId, SkillTrial.batch(trial.draftId, '')),
    );
    if (decision === 'wait') return;
    const now = new Date();
    await this.transaction(async (tx) => {
      const drafts = new SkillDraftRepository(tx);
      const skills = new SkillRepository(tx);
      const seen = await drafts.load(spaceId, trial.draftId);
      const skill = await skills.lockByName(spaceId, seen.name);
      if (!skill || skill.pilotDraftId !== trial.draftId || skill.pilotPhase !== 'trial') return;
      const draft = await drafts.lock(spaceId, trial.draftId);
      const revision = skill.pilotRevision;
      if (decision === 'share') skill.shareTrial(now);
      else {
        skill.dropPilot(now);
        if (draft.piloting) draft.dismiss(now);
      }
      await skills.save(skill);
      await drafts.save(draft);
      // 기록만 알림 (SkillPilotService.notice와 같은 묶음: 스킬마다)
      await new Notices(tx).post({
        space_id: spaceId,
        kind: TaskNotices.SKILL_CHANGED,
        severity: NoticeKind.LOG,
        title:
          decision === 'share'
            ? `스킬 ${seen.name}의 새 판(버전 ${revision})이 골든 과제에서 지금 판 이상이라 일의 일부에 시범으로 써요`
            : `스킬 ${seen.name}의 새 판(버전 ${revision})을 되돌렸어요: 골든 과제에서 지금 판보다 나빴어요`,
        body: null,
        link: '/admin/skills',
        group_key: `skill-changed:${seen.name}`,
        data: { skill: seen.name },
      });
    });
  }
}
