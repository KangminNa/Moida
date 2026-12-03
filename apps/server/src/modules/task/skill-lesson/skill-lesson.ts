import { BaseEntity, DomainEvent, RuleViolation, TableEntity } from '../../platform';
import type { SkillLessonNew, SkillLessonRow } from '../task.tables';
import { LessonLines } from './lesson-lines.policy';
import { LessonProposedView, SkillLessonView } from './skill-lesson.view';

// 스킬의 교훈 한 줄 (task.skill_lessons, Moida 2 S4c, docs/운영.md 5.1 · 5.4). 배운 규칙(R<n>)을 스킬에 붙인 것:
// 이름은 <스킬>/L<n>이고, 러너에게 줄 때 SKILL.md의 "## 교훈"에 얹힌다 (LessonLines).
// 에이전트가 처음 낸 줄은 후보(candidate)이고 같은 교훈이 한 번 더 나오면(seen 2) 쓰는 줄(active)이 된다 (5.2의 4).
// 관리자가 콘솔에서 쓴 줄(written_by owner)은 바로 쓰는 줄이고, AI는 그 줄을 내리지 못한다 (원칙 3, 5.3).
// 글 · 스킬 · 번호는 처음 그대로다 (원칙 2, DB 트리거도 막는다): 고치기 · 합치기는 새 줄을 만들고 옛 줄을 내려 새 줄을 가리킨다.
// 도움 · 해로움 횟수는 판정 · 수정 요청마다 저장소가 센다 (version을 올리지 않는다)
export class SkillLesson extends TableEntity<SkillLessonRow, SkillLessonNew> {
  static readonly CANDIDATE = 'candidate';
  static readonly ACTIVE = 'active';
  static readonly RETIRED = 'retired';
  static readonly BODY_MAX = 300;
  /** 후보가 쓰는 줄이 되는 횟수 (같은 교훈 2번, 5.2의 4) */
  static readonly SEEN_TO_ACTIVE = 2;
  static readonly CHANGED = 'task.lesson.changed';

  /** 새 줄. 관리자가 쓰면 바로 쓰는 줄, 에이전트가 내면 후보 */
  static open(
    fields: {
      spaceId: string;
      skill: string;
      seq: number;
      body: string;
      sourceTaskId: string | null;
      byOwner: boolean;
    },
    now: Date,
  ): SkillLesson {
    const text = SkillLesson.clean(fields.body);
    if (text.length < 1 || text.length > SkillLesson.BODY_MAX)
      throw new RuleViolation(`교훈은 1~${SkillLesson.BODY_MAX}자 한 줄이에요`);
    const lesson = new SkillLesson(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        skill: fields.skill,
        seq: fields.seq,
        body: text,
        status: fields.byOwner ? SkillLesson.ACTIVE : SkillLesson.CANDIDATE,
        seen: 1,
        source_task_id: fields.sourceTaskId,
        written_by: fields.byOwner ? 'owner' : 'ai',
        created_at: now,
        updated_at: now,
      },
      true,
    );
    lesson.announce();
    return lesson;
  }

  static restore(row: SkillLessonRow): SkillLesson {
    return new SkillLesson(row);
  }

  /** 한 줄로 (줄바꿈 · 겹친 공백을 하나로) */
  static clean(body: string): string {
    return body.replace(/\s+/g, ' ').trim();
  }

  get skill(): string {
    return this.row.skill;
  }

  get live(): boolean {
    return this.row.status !== SkillLesson.RETIRED;
  }

  get active(): boolean {
    return this.row.status === SkillLesson.ACTIVE;
  }

  get byOwner(): boolean {
    return this.row.written_by === 'owner';
  }

  /** 같은 교훈인가 (글의 겹침, LessonLines.similar) */
  sameAs(body: string): boolean {
    return LessonLines.similar(this.row.body, body);
  }

  /** 이 일이 낸 줄인가 (같은 일이 같은 교훈을 다시 내도 한 번만 센다) */
  cameFrom(taskId: string): boolean {
    return this.row.source_task_id === taskId;
  }

  /** 지시문 · 화면의 이름 */
  get label(): string {
    return `${this.row.skill}/L${this.row.seq}`;
  }

  /** 같은 교훈이 또 나왔다: 한 번 더 세고, 후보가 SEEN_TO_ACTIVE번이 되면 쓰는 줄로 */
  seenAgain(now: Date): void {
    if (!this.live) throw new RuleViolation(`내린 교훈이에요: ${this.label}`);
    this.put('seen', this.row.seen + 1);
    if (this.row.status === SkillLesson.CANDIDATE && this.row.seen >= SkillLesson.SEEN_TO_ACTIVE)
      this.put('status', SkillLesson.ACTIVE);
    this.put('updated_at', now);
    this.announce();
  }

  /**
   * 내리기 · 되살리기. 고치기 · 합치기로 내리면 새 줄을 가리킨다. 같으면 그대로.
   * 되살리면 쓰는 줄이다 (관리자가 정했다)
   */
  changeStatus(status: string, now: Date, replacedBy: string | null = null): void {
    if (status !== SkillLesson.ACTIVE && status !== SkillLesson.RETIRED)
      throw new RuleViolation('교훈의 상태는 active · retired 중 하나예요');
    if (status === this.row.status && replacedBy === null) return;
    if (replacedBy === this.id) throw new RuleViolation('자기 자신으로 바꿀 수 없어요');
    this.put('status', status);
    this.put('retired_at', status === SkillLesson.RETIRED ? now : null);
    if (replacedBy !== null) this.put('replaced_by', replacedBy);
    this.put('updated_at', now);
    this.announce();
  }

  /** 에이전트가 내리거나 합칠 수 있는가: 관리자가 쓴 줄은 아니다 (원칙 3) */
  assertAgentMay(): void {
    if (this.byOwner)
      throw new RuleViolation(`관리자가 쓴 교훈은 바꾸지 않아요: ${this.label} (제안은 메모로)`);
    if (!this.live) throw new RuleViolation(`이미 내린 교훈이에요: ${this.label}`);
  }

  view(): SkillLessonView {
    return new SkillLessonView(this.row);
  }

  /** propose_lesson의 답 (merged: 같은 교훈을 한 번 더 셌다) */
  proposedView(merged: boolean): LessonProposedView {
    return new LessonProposedView(this.row, merged);
  }

  private announce(): void {
    this.record(
      new DomainEvent(SkillLesson.CHANGED, 1, this.row.space_id, {
        lessonId: this.id,
        skill: this.row.skill,
        status: this.row.status,
      }),
    );
  }
}
