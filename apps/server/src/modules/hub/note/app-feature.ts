import { BaseEntity, RuleViolation, TableEntity } from '../../platform';
import type {
  AppFeatureNew,
  AppFeatureRevisionBy,
  AppFeatureRevisionNew,
  AppFeatureRow,
} from '../hub.tables';
import { AppNote } from './app-note';
import type { AppPlace } from './app-place.policy';

/** 카드의 글: 언제 쓰나 · 하는 법 · 끝난 모습 */
export interface FeatureText {
  readonly when: string;
  readonly steps: readonly string[];
  readonly done: string;
}

/** 새 판을 쓴 쪽: 정리 큐(배운 일의 스크립트)나 사람 */
export interface FeatureSource {
  readonly by: AppFeatureRevisionBy;
  readonly note: string;
  readonly scriptId: string | null;
}

// 앱 · 사이트의 기능 하나 (hub.app_features + hub.app_feature_revisions, V5c 2026-12-24, docs/허브.md 5z-2장).
// 규칙은 사용법(AppNote)과 같다: 판은 추가만, 사람이 고친 판은 고정, 지금 판으로 자꾸 실패하면 새 판이 나올 때까지 쉰다
export class AppFeature extends TableEntity<AppFeatureRow, AppFeatureNew> {
  static readonly NAME_MAX = 40;
  static readonly TEXT_MAX = 200;
  static readonly STEPS_MAX = 8;
  /** 공간마다 카드 수 (프로토콜의 한도와 같다) */
  static readonly MAX = 500;
  /** 자리마다 카드 수 */
  static readonly PLACE_MAX = 40;
  /** 카드마다 하루에 쌓는 새 판 (큐) */
  static readonly REVISIONS_PER_DAY = 5;
  private readonly drafts: AppFeatureRevisionNew[] = [];

  static open(
    spaceId: string,
    place: AppPlace,
    name: string,
    text: FeatureText,
    from: FeatureSource,
    now: Date,
  ): AppFeature {
    const made = new AppFeature(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        ...place,
        name: AppFeature.nameOf(name),
        revision: 1,
        disabled: false,
        pinned: false,
        uses: 0,
        fails: 0,
        recent: '',
        created_at: now,
        updated_at: now,
      },
      true,
    );
    made.draft(1, text, from, now);
    return made;
  }

  static restore(row: AppFeatureRow): AppFeature {
    return new AppFeature(row);
  }

  /** 같은 기능인지는 이름으로 본다: 빈칸을 하나로 */
  static nameOf(raw: string): string {
    const name = raw.replace(/\s+/g, ' ').trim();
    if (!name || name.length > AppFeature.NAME_MAX)
      throw new RuleViolation(`기능 이름은 1~${AppFeature.NAME_MAX}자예요`);
    return name;
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get revision(): number {
    return this.row.revision;
  }

  get disabled(): boolean {
    return this.row.disabled;
  }

  /** 컴퓨터에 보내는가 */
  get live(): boolean {
    return AppNote.usable(this.row);
  }

  /** 새 판. 사람의 것은 고정하고, 큐의 것은 고정한 판이 없을 때만 지금 판이 된다 */
  revise(text: FeatureText, from: FeatureSource, last: number, today: number, now: Date): void {
    if (from.by === 'moda' && this.row.disabled)
      throw new RuleViolation('사람이 끈 기능은 고치지 못해요').because('disabled');
    if (from.by === 'moda' && today >= AppFeature.REVISIONS_PER_DAY)
      throw new RuleViolation(`기능마다 하루 ${AppFeature.REVISIONS_PER_DAY}판까지예요`).because(
        'revision_limit',
      );
    this.draft(last + 1, text, from, now);
    if (from.by === 'human' || !this.row.pinned) this.move(last + 1);
    if (from.by === 'human') this.put('pinned', true);
    this.put('updated_at', now);
  }

  /** 이 카드를 보고 끝난 일 하나를 센다. 이 일로 흔들리기 시작했으면 true */
  count(ok: boolean, revision: number, now: Date): boolean {
    const was = AppNote.shaky(this.row.recent);
    this.put('uses', this.row.uses + 1);
    if (!ok) this.put('fails', this.row.fails + 1);
    if (revision === this.row.revision)
      this.put('recent', `${this.row.recent}${ok ? 'o' : 'x'}`.slice(-5));
    this.put('updated_at', now);
    return !was && AppNote.shaky(this.row.recent);
  }

  pick(revision: number, now: Date): void {
    if (revision !== this.row.revision) this.move(revision);
    this.put('pinned', true);
    this.put('updated_at', now);
  }

  unpin(now: Date): void {
    this.put('pinned', false);
    this.put('updated_at', now);
  }

  turn(on: boolean, now: Date): void {
    this.put('disabled', !on);
    this.put('updated_at', now);
  }

  pullRevisions(): AppFeatureRevisionNew[] {
    return this.drafts.splice(0);
  }

  private move(revision: number): void {
    this.put('revision', revision);
    this.put('recent', '');
  }

  private draft(revision: number, text: FeatureText, from: FeatureSource, now: Date): void {
    const steps = text.steps
      // 차례는 목록이 매긴다: 앞에 적어 온 번호 · 기호는 뺀다
      .map((s) => AppFeature.line(s).replace(/^(?:[-*•·]|\d{1,2}[.)])\s*/, ''))
      .filter(Boolean);
    const when = AppFeature.line(text.when);
    const done = AppFeature.line(text.done);
    if (!when || !done || steps.length === 0)
      throw new RuleViolation('언제 쓰는지 · 하는 법 · 끝난 모습을 모두 적어 주세요');
    if (steps.length > AppFeature.STEPS_MAX)
      throw new RuleViolation(`하는 법은 ${AppFeature.STEPS_MAX}단계까지예요`);
    if ([when, done, ...steps].some((s) => s.length > AppFeature.TEXT_MAX))
      throw new RuleViolation(`한 칸은 ${AppFeature.TEXT_MAX}자까지예요`);
    this.drafts.push({
      feature_id: this.id,
      revision,
      use_when: when,
      steps,
      done_when: done,
      by: from.by,
      note: from.note.slice(0, 500),
      from_script_id: from.scriptId,
      created_at: now,
    });
  }

  private static line(raw: string): string {
    return raw.replace(/\s+/g, ' ').trim();
  }
}
