import { BaseEntity, NotFound, RuleViolation, TableEntity } from '../../platform';
import { TaskKinds } from '../task/task-kinds';
import type { SkillNew, SkillRevisionNew, SkillRow } from '../task.tables';
import { PromptTemplates } from './prompt-templates';
import { SkillSavedView } from './skill.view';
import type { SkillFiles } from './skill-files';

// 러너 스킬 하나의 콘솔 판들 (task.skills + task.skill_revisions, 기획서 결정 2026-11-10).
// 저장소 판(서버 이미지의 skills/) 위에 주인이 고친 판을 얹는다. 판은 추가만 하고(트리거), 지금 쓰는 판(active_revision)만 바뀐다.
// 비어 있으면 저장소 판을 쓴다. 되돌리기도 지금 쓰는 판을 옮기는 것이다 (판 자체는 그대로).
// 스킬은 AI에게 주는 지시일 뿐이라 권한 · 결재 · 격리를 넓히지 못한다. 고치는 것은 주인만 (SkillService).
// 에이전트가 만든 스킬(2026-11-28, 받아들인 제안)은 저장소 판이 없다: 콘솔 판만 있고 바탕(based_on)이 비어 있다.
// 내린 스킬(retired_at)은 에이전트의 스킬 목록 · use_skill에서 빠진다. 판 · 기록은 그대로라 되살리면 다시 쓴다
export class Skill extends TableEntity<SkillRow, SkillNew> {
  static readonly NOTE_MAX = 500;
  /** 이번에 쌓을 판 (saveParts가 넣는다) */
  private added: SkillRevisionNew | null = null;

  /** 처음 고칠 때 만든다. 판이 하나도 없으면 저장소 판을 쓴다 */
  static open(spaceId: string, name: string, now: Date): Skill {
    return new Skill(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        name,
        active_revision: null,
        revisions: 0,
        retired_at: null,
        created_at: now,
        updated_at: now,
        pilot_revision: null,
        pilot_started_at: null,
        pilot_draft_id: null,
        pilot_phase: null,
      },
      true,
    );
  }

  static restore(row: SkillRow): Skill {
    return new Skill(row);
  }

  get name(): string {
    return this.row.name;
  }

  /** 지금 쓰는 콘솔 판. null이면 저장소 판 */
  get activeRevision(): number | null {
    return this.row.active_revision;
  }

  /**
   * 주인이 고친 새 판을 쌓고 바로 그 판을 쓴다. based_on은 그때 저장소 판(repo)의 해시 (에이전트가 만든 스킬은 저장소 판이 없어 null).
   * 지시문 틀(moida-runner)은 저장소 판과 틀 이름 · 자리가 맞아야 한다: 러너와 서버가 이름으로 찾고 아는 자리만 채운다
   */
  addRevision(files: SkillFiles, repo: SkillFiles | null, note: string, now: Date): void {
    this.assertNoPilot();
    const revision = this.stack(files, repo, note, now);
    this.put('active_revision', revision);
  }

  /** 지금 시범 중인 판 (Moda 2 S4c). 없으면 null */
  get pilotRevision(): number | null {
    return this.row.pilot_revision;
  }

  get pilotStartedAt(): Date | null {
    return this.row.pilot_started_at;
  }

  get pilotDraftId(): string | null {
    return this.row.pilot_draft_id;
  }

  /** 시범의 단계: 골든 비교(trial) · 일의 몫으로 나눠 쓰기(share). 시범이 아니면 null */
  get pilotPhase(): string | null {
    return this.row.pilot_phase;
  }

  /**
   * 시범 판을 쌓는다 (Moda 2 S4c, docs/운영.md 5.2): 지금 쓰는 판은 그대로, 일의 일부(SkillPilot.SHARE)만 새 판으로 돈다.
   * 시범은 한 번에 하나, 지시문 틀은 시범하지 않는다 (러너 · 서버가 모든 일에 같은 틀을 채운다).
   * trial이면 먼저 골든 과제로 지금 판과 견주고(5.2의 5, SkillTrial), 통과해야 나눠 쓰기로 간다 (shareTrial)
   */
  startPilot(
    files: SkillFiles,
    repo: SkillFiles | null,
    note: string,
    draftId: string,
    now: Date,
    trial = false,
  ): number {
    if (this.row.pilot_revision !== null) throw new RuleViolation('이 스킬은 이미 시범 중이에요');
    if (this.row.name === PromptTemplates.SKILL)
      throw new RuleViolation('지시문 틀은 시범하지 않아요');
    const revision = this.stack(files, repo, note, now);
    this.put('pilot_revision', revision);
    this.put('pilot_started_at', now);
    this.put('pilot_draft_id', draftId);
    this.put('pilot_phase', trial ? 'trial' : 'share');
    return revision;
  }

  /** 골든 비교를 지났다: 일의 몫으로 나눠 쓰기를 시작한다 (기간은 지금부터) */
  shareTrial(now: Date): void {
    if (this.row.pilot_phase !== 'trial') throw new RuleViolation('골든 비교 중인 시범이 없어요');
    this.put('pilot_phase', 'share');
    this.put('pilot_started_at', now);
    this.put('updated_at', now);
  }

  /** 시범 판을 반영한다: 지금 쓰는 판이 된다 */
  promotePilot(now: Date): void {
    const pilot = this.row.pilot_revision;
    if (pilot === null) throw new RuleViolation('시범 중인 판이 없어요');
    this.put('active_revision', pilot);
    this.endPilot(now);
  }

  /** 시범을 거둔다 (나빠졌거나 판단할 일이 모이지 않음): 지금 판은 그대로, 시범 판은 판 기록으로만 남는다 */
  dropPilot(now: Date): void {
    if (this.row.pilot_revision === null) return;
    this.endPilot(now);
  }

  /** 시범 중에는 판을 바꾸지 않는다: 견줄 판이 흔들린다. 제안 목록에서 반영하거나 되돌린 뒤 바꾼다 */
  private assertNoPilot(): void {
    if (this.row.pilot_revision !== null)
      throw new RuleViolation(
        `버전 ${this.row.pilot_revision}을(를) 시범 중이에요. 제안 목록에서 반영하거나 되돌린 뒤 바꿔요`,
      );
  }

  private endPilot(now: Date): void {
    this.put('pilot_revision', null);
    this.put('pilot_started_at', null);
    this.put('pilot_draft_id', null);
    this.put('pilot_phase', null);
    this.put('updated_at', now);
  }

  /** 새 판 하나를 쌓는다 (쓰는 판은 부르는 쪽이 정한다). 쌓은 판 번호 */
  private stack(files: SkillFiles, repo: SkillFiles | null, note: string, now: Date): number {
    const text = note.trim();
    if (text.length > Skill.NOTE_MAX) throw new RuleViolation(`메모는 ${Skill.NOTE_MAX}자까지예요`);
    if (this.row.name === PromptTemplates.SKILL && repo) PromptTemplates.assertFits(files, repo);
    const revision = this.row.revisions + 1;
    this.put('revisions', revision);
    this.put('updated_at', now);
    this.added = {
      id: BaseEntity.newId(),
      skill_id: this.id,
      revision,
      files: files.toRecord(),
      hash: files.hash,
      based_on: repo?.hash ?? null,
      note: text,
      created_at: now,
    };
    return revision;
  }

  /** 쓸 판을 옮긴다. null이면 저장소 판. 이미 그 판이면 아무것도 바뀌지 않는다 */
  activate(revision: number | null, now: Date): void {
    this.assertNoPilot();
    if (revision !== null && (revision < 1 || revision > this.row.revisions))
      throw new NotFound(`없는 버전이에요: ${revision}`);
    if (revision === this.row.active_revision) return;
    this.put('active_revision', revision);
    this.put('updated_at', now);
  }

  get retired(): boolean {
    return this.row.retired_at !== null;
  }

  /** 내리기 · 되살리기. 같으면 그대로. 일 종류의 기본 스킬과 지시문 틀은 내리지 않는다 (일이 늘 그것으로 돈다) */
  setRetired(retired: boolean, now: Date): void {
    if (retired && Skill.fixed(this.row.name))
      throw new RuleViolation(`${this.row.name}은(는) 일 종류의 기본 스킬이라 내리지 않아요`);
    if (retired === this.retired) return;
    this.assertNoPilot();
    this.put('retired_at', retired ? now : null);
    this.put('updated_at', now);
  }

  /** 내리지 못하는 스킬 (일 종류의 기본 스킬 · 지시문 틀) */
  static fixed(name: string): boolean {
    return name === PromptTemplates.SKILL || Object.values(TaskKinds.SKILLS).includes(name);
  }

  /** 저장할 새 판 (Repository가 부른다) */
  get addedRevision(): SkillRevisionNew | null {
    return this.added;
  }

  view(): SkillSavedView {
    return new SkillSavedView(this.row);
  }
}
