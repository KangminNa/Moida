import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Database,
  Forbidden,
  NoticeKind,
  Notices,
  type Sql,
  SystemActor,
} from '../../platform';
import { RepoSkillGateway } from '../skill/repo-skill.gateway';
import { Skill } from '../skill/skill';
import { SkillRepository } from '../skill/skill.repository';
import { SkillFiles } from '../skill/skill-files';
import { SkillPilot } from '../skill/skill-pilot.policy';
import { SkillUseQuery } from '../skill-use/skill-use.query';
import type { SkillRow } from '../task.tables';
import { TaskNotices } from '../task-notices';
import { SkillDraft } from './skill-draft';
import { SkillDraftRepository } from './skill-draft.repository';

// 스킬 바뀜 (Moda 2 S4c, docs/운영.md 5.2 · D16): 에이전트의 제안 → 서버 검사(SkillRisks) → 시범(일의 20%) → 반영 · 되돌림.
// 제안한 일이 끝나면 그 일의 쓰기 제안마다: 내 승인이 필요한 것(5.3)이면 그대로 두고(스킬 메뉴에서 받아들인다), 새 스킬이면 바로 더하고
// (견줄 판이 없고 에이전트가 점수로 골라 쓴다), 있는 스킬이면 시범 판으로 쌓는다. 일이 끝날 때마다 시범 중인 스킬을 판정해
// 반영 · 되돌림 · 거둠을 하고 관리자에게 한 줄(기록만 알림)로 알린다. 잠그는 순서: 스킬 → 제안
@Injectable()
export class SkillPilotService extends BaseService {
  constructor(
    db: Database,
    private readonly repo: RepoSkillGateway,
    private readonly uses: SkillUseQuery,
  ) {
    super(db);
  }

  /** 일이 끝났다: 그 일의 기다리는 쓰기 제안을 시범으로 (두 번 불려도 같다: 시범 중 · 정한 제안은 넘어간다) */
  async start(actor: Actor, spaceId: string, taskId: string): Promise<void> {
    if (!(actor instanceof SystemActor)) throw new Forbidden('system');
    const now = new Date();
    await this.transaction(async (tx) => {
      const drafts = new SkillDraftRepository(tx);
      if ((await drafts.taskStatus(taskId)) !== 'done') return;
      const names = (await drafts.openWrites(taskId)).map((d) => [d.id, d.name] as const);
      for (const [id, name] of names) {
        const skills = new SkillRepository(tx);
        const found = await skills.lockByName(spaceId, name);
        const draft = await drafts.lock(spaceId, id);
        if (draft.piloting || found?.pilotRevision != null || found?.retired) continue;
        const active = await skills.activeRevision(spaceId, name);
        const repoFiles = this.repo.get(name);
        const current = active
          ? SkillFiles.trusted(active.files as Record<string, string>)
          : repoFiles;
        if ((current?.hash ?? null) !== draft.baseHash) continue;
        const ownerWrote = active !== null && !active.note.startsWith(SkillDraft.AGENT_NOTE);
        const facts = {
          writes: draft.writes,
          warnings: draft.warnings,
          sourceUrl: draft.sourceUrl,
          ownerWrote,
        };
        if (SkillPilot.ownerNeeded(facts) !== null) continue;
        const skill = found ?? Skill.open(spaceId, name, now);
        if (current === null) {
          skill.addRevision(draft.files(current), repoFiles, draft.adoptNote, now);
          draft.adopt(skill.activeRevision, now);
          await SkillPilotService.notice(
            tx,
            spaceId,
            name,
            `새 스킬 ${name}을(를) 더했어요 (에이전트의 제안)`,
          );
        } else {
          const revision = skill.startPilot(
            draft.files(current),
            repoFiles,
            draft.adoptNote,
            draft.id,
            now,
          );
          draft.startPilot(revision, now);
          await SkillPilotService.notice(
            tx,
            spaceId,
            name,
            `스킬 ${name}의 새 판(버전 ${revision})을 일의 ${SkillPilot.SHARE}%에 시범으로 써요`,
          );
        }
        await skills.save(skill);
        await drafts.save(draft);
      }
    });
  }

  /** 시범 중인 스킬을 판정한다: 반영 · 되돌림 · 거둠 (기다릴 것은 그대로) */
  async judge(actor: Actor, spaceId: string): Promise<void> {
    if (!(actor instanceof SystemActor)) throw new Forbidden('system');
    const pilots = await this.transaction((tx) => new SkillRepository(tx).piloting(spaceId));
    const now = new Date();
    for (const p of pilots) {
      const rows = await this.uses.rowsOf(actor, spaceId, p.name);
      const pilot = SkillPilot.sum(
        rows.filter((r) => r.source === 'console' && r.revision === p.pilot_revision),
      );
      const active = SkillPilot.sum(
        rows.filter((r) =>
          p.active_revision === null
            ? r.source === 'repo'
            : r.source === 'console' && r.revision === p.active_revision,
        ),
      );
      if (p.pilot_started_at === null) continue;
      const decision = SkillPilot.decide(pilot, active, p.pilot_started_at, now);
      if (decision === 'wait') continue;
      await this.transaction((tx) => SkillPilotService.settle(tx, p, decision, now));
    }
  }

  private static async settle(
    tx: Sql,
    seen: SkillRow,
    decision: 'promote' | 'drop' | 'expire',
    now: Date,
  ): Promise<void> {
    const skills = new SkillRepository(tx);
    const skill = await skills.lockByName(seen.space_id, seen.name);
    if (!skill || skill.pilotRevision !== seen.pilot_revision) return;
    const draftId = skill.pilotDraftId;
    const revision = skill.pilotRevision;
    if (decision === 'promote') skill.promotePilot(now);
    else skill.dropPilot(now);
    await skills.save(skill);
    if (draftId) {
      const drafts = new SkillDraftRepository(tx);
      const draft = await drafts.lock(seen.space_id, draftId);
      if (draft.piloting) {
        if (decision === 'promote') draft.adopt(revision, now);
        else draft.dismiss(now);
        await drafts.save(draft);
      }
    }
    const text = {
      promote: `스킬 ${seen.name}의 새 판(버전 ${revision})을 반영했어요: 시범에서 지금 판보다 나쁘지 않았어요`,
      drop: `스킬 ${seen.name}의 새 판(버전 ${revision})을 되돌렸어요: 시범에서 지금 판보다 나빴어요`,
      expire: `스킬 ${seen.name}의 시범(버전 ${revision})을 거뒀어요: ${SkillPilot.DAYS_MAX}일 동안 견줄 일이 모이지 않았어요`,
    }[decision];
    await SkillPilotService.notice(tx, seen.space_id, seen.name, text);
  }

  /** 관리자에게 한 줄 (기록만 알림, 스킬마다 묶음) */
  private static notice(tx: Sql, spaceId: string, name: string, title: string): Promise<void> {
    return new Notices(tx).post({
      space_id: spaceId,
      kind: TaskNotices.SKILL_CHANGED,
      severity: NoticeKind.LOG,
      title,
      body: null,
      link: '/admin/skills',
      group_key: `skill-changed:${name}`,
      data: { skill: name },
    });
  }
}
