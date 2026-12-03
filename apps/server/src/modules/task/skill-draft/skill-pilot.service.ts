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
import { ChatReview } from '../chat/chat-review.policy';
import { RepoSkillGateway } from '../skill/repo-skill.gateway';
import { Skill } from '../skill/skill';
import { SkillQuery } from '../skill/skill.query';
import { SkillRepository } from '../skill/skill.repository';
import { SkillCheck } from '../skill/skill-check.policy';
import { SkillFiles } from '../skill/skill-files';
import { SkillPilot } from '../skill/skill-pilot.policy';
import { SkillUseQuery } from '../skill-use/skill-use.query';
import { CreateTaskInput } from '../task/task.input';
import { TaskService } from '../task/task.service';
import type { GoldenTaskRow, SkillRow } from '../task.tables';
import { TaskNotices } from '../task-notices';
import { SkillDraft } from './skill-draft';
import { SkillDraftRepository } from './skill-draft.repository';
import { SkillTrialService } from './skill-trial.service';

/** 시범 · 반영해도 되는 제안과 그 스킬 (잠근 뒤) */
interface PilotReady {
  draft: SkillDraft;
  found: Skill | null;
  current: SkillFiles | null;
  repoFiles: SkillFiles | null;
}

/** 시범을 골든 비교로 시작한 제안 (트랜잭션 뒤에 골든 일을 연다) */
interface TrialAsk {
  draftId: string;
  skill: string;
  goldens: GoldenTaskRow[];
}

// 스킬 바뀜 (Moda 2 S4c, docs/운영.md 5.2 · D16): 에이전트의 제안 → 서버 검사(SkillRisks) → 시험(검토 에이전트, SkillCheck) → 시범(일의 20%) → 반영 · 되돌림.
// 제안한 일이 끝나면 그 일의 쓰기 제안마다: 내 승인이 필요한 것(5.3)이면 그대로 두고(스킬 메뉴에서 받아들인다), 새 스킬이면 바로 더하고
// (견줄 판이 없고 에이전트가 점수로 골라 쓴다), 있는 스킬이면 시범 판으로 쌓는다. 일이 끝날 때마다 시범 중인 스킬을 판정해
// 반영 · 되돌림 · 거둠을 하고 관리자에게 한 줄(기록만 알림)로 알린다. 잠그는 순서: 스킬 → 제안
@Injectable()
export class SkillPilotService extends BaseService {
  constructor(
    db: Database,
    private readonly repo: RepoSkillGateway,
    private readonly uses: SkillUseQuery,
    private readonly skills: SkillQuery,
    private readonly tasks: TaskService,
    private readonly trials: SkillTrialService,
  ) {
    super(db);
  }

  /**
   * 일이 끝났다 (두 번 불려도 같다: 시범 중 · 정한 제안은 넘어간다).
   * 스킬 시험 일이면 그 판정으로 제안을 시범 · 반영하거나 버린다. 그 밖의 일이면 그 일의 기다리는 쓰기 제안마다
   * 서버 검사를 지난 것을 검토 에이전트의 시험(SkillCheck)에 보낸다. 시험할 검토 에이전트가 없으면 바로 시범 · 반영
   */
  async start(actor: Actor, spaceId: string, taskId: string): Promise<void> {
    if (!(actor instanceof SystemActor)) throw new Forbidden('system');
    const now = new Date();
    const trials: TrialAsk[] = [];
    const asks = await this.transaction(async (tx) => {
      const drafts = new SkillDraftRepository(tx);
      const task = await drafts.taskOf(taskId);
      if (task?.status !== 'done') return [];
      const checked = SkillCheck.draftOf(task.request_id);
      if (checked !== null) {
        const trial = await this.checked(actor, tx, spaceId, checked, task.result, now);
        if (trial) trials.push(trial);
        return [];
      }
      const checker = await drafts.checkerOf(spaceId);
      const asks: CreateTaskInput[] = [];
      for (const open of await drafts.openWrites(taskId)) {
        const ready = await this.ready(tx, spaceId, open.id);
        if (ready === null) continue;
        if (checker === null || checker === ready.draft.agentId) {
          const trial = await this.pilotOrAdd(actor, tx, spaceId, ready, now);
          if (trial) trials.push(trial);
          continue;
        }
        const proposed = ready.draft.files(ready.current);
        const fields = SkillCheck.fields(
          ready.draft.name,
          ready.current,
          proposed,
          ready.draft.adoptNote,
        );
        const instruction = (await this.skills.prompts(actor, spaceId)).fill('skill-check', fields);
        asks.push(
          CreateTaskInput.from({
            requestId: SkillCheck.requestId(ready.draft.id),
            agentId: checker,
            title: SkillCheck.title(ready.draft.name),
            instruction,
            priority: SkillCheck.PRIORITY,
          }),
        );
      }
      return asks;
    });
    for (const ask of asks) await this.tasks.request(actor, spaceId, ask);
    for (const t of trials) await this.trials.open(actor, spaceId, t.draftId, t.skill, t.goldens);
  }

  /** 스킬 시험의 판정: 통과면 시범 · 반영, 아니면 제안을 버리고 한 줄 알림 */
  private async checked(
    actor: Actor,
    tx: Sql,
    spaceId: string,
    draftId: string,
    result: unknown,
    now: Date,
  ): Promise<TrialAsk | null> {
    const text = String((result as { text?: unknown } | null)?.text ?? '');
    const verdict = ChatReview.parse(text);
    if (verdict.verdict === ChatReview.PASS) {
      const ready = await this.ready(tx, spaceId, draftId);
      return ready === null ? null : this.pilotOrAdd(actor, tx, spaceId, ready, now);
    }
    const drafts = new SkillDraftRepository(tx);
    const draft = await drafts.lock(spaceId, draftId);
    if (draft.piloting || draft.decided) return null;
    draft.dismiss(now);
    await drafts.save(draft);
    await SkillPilotService.notice(
      tx,
      spaceId,
      draft.name,
      `스킬 ${draft.name}의 제안을 버렸어요: 시험에서 떨어졌어요 (${verdict.summary.slice(0, 120)})`,
    );
    return null;
  }

  /** 제안을 시범 · 반영해도 되는가: 기다리는 제안 · 시범 중이 아닌 스킬 · 본 판 그대로 · 내 승인이 필요하지 않음 (잠근다) */
  private async ready(tx: Sql, spaceId: string, draftId: string): Promise<PilotReady | null> {
    const drafts = new SkillDraftRepository(tx);
    const skills = new SkillRepository(tx);
    const seen = await drafts.lock(spaceId, draftId);
    const found = await skills.lockByName(spaceId, seen.name);
    const draft = await drafts.lock(spaceId, draftId);
    if (draft.piloting || draft.decided || found?.pilotRevision != null || found?.retired)
      return null;
    const active = await skills.activeRevision(spaceId, draft.name);
    const repoFiles = this.repo.get(draft.name);
    const current = active ? SkillFiles.trusted(active.files as Record<string, string>) : repoFiles;
    if ((current?.hash ?? null) !== draft.baseHash) return null;
    const ownerWrote = active !== null && !active.note.startsWith(SkillDraft.AGENT_NOTE);
    const facts = {
      writes: draft.writes,
      warnings: draft.warnings,
      sourceUrl: draft.sourceUrl,
      ownerWrote,
    };
    if (SkillPilot.ownerNeeded(facts) !== null) return null;
    return { draft, found, current, repoFiles };
  }

  /**
   * 새 스킬은 바로 더하고, 있는 스킬은 시범 판으로 쌓는다. 그 역할의 고른 골든 과제가 있으면 먼저 골든 비교(trial)로:
   * 돌려줄 TrialAsk로 트랜잭션 뒤에 골든 일을 연다 (5.2의 5)
   */
  private async pilotOrAdd(
    actor: Actor,
    tx: Sql,
    spaceId: string,
    r: PilotReady,
    now: Date,
  ): Promise<TrialAsk | null> {
    const { draft, current, repoFiles } = r;
    const name = draft.name;
    const skill = r.found ?? Skill.open(spaceId, name, now);
    let trial: TrialAsk | null = null;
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
      const proposed = draft.files(current);
      const goldens = await this.trials.goldensFor(actor, spaceId, proposed.roles);
      const trying = goldens.length > 0;
      const revision = skill.startPilot(
        proposed,
        repoFiles,
        draft.adoptNote,
        draft.id,
        now,
        trying,
      );
      draft.startPilot(revision, now);
      if (trying) trial = { draftId: draft.id, skill: name, goldens };
      await SkillPilotService.notice(
        tx,
        spaceId,
        name,
        trying
          ? `스킬 ${name}의 새 판(버전 ${revision})을 골든 과제 ${goldens.length}개로 지금 판과 견줘요`
          : `스킬 ${name}의 새 판(버전 ${revision})을 일의 ${SkillPilot.SHARE}%에 시범으로 써요`,
      );
    }
    await new SkillRepository(tx).save(skill);
    await new SkillDraftRepository(tx).save(draft);
    return trial;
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
      // 골든 비교 중이면 판정은 SkillTrialService가 한다: 여기서는 기간이 지났는지만
      const decision =
        p.pilot_phase === 'trial'
          ? SkillPilot.decide(SkillPilot.sum([]), SkillPilot.sum([]), p.pilot_started_at, now)
          : SkillPilot.decide(pilot, active, p.pilot_started_at, now);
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
