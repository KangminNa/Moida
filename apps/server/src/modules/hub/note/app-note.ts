import { BaseEntity, RuleViolation, TableEntity } from '../../platform';
import type { AppNoteNew, AppNoteRevisionBy, AppNoteRevisionNew, AppNoteRow } from '../hub.tables';
import type { AppPlace } from './app-place.policy';

// 앱 하나 · 사이트 하나의 사용법 (hub.app_notes + hub.app_note_revisions, V3b 2026-12-22, docs/허브.md 5r장).
// 참고 글이다: 화면과 다르면 화면을 따르고, 보내기 · 지우기의 확인은 사용법이 무엇이라 적든 그대로다.
// 판은 추가만 한다. 사람이 고친 판(pinned)은 큐가 새 판을 쌓기만 하고 옮기지 않는다 (원칙 3).
// 지금 판으로 한 최근 다섯 번 가운데 셋을 실패하면 새 판이 나올 때까지 컴퓨터에 보내지 않는다.
// 사람이 정한 판은 멈추지 않고 화면에 표시만 한다
export class AppNote extends TableEntity<AppNoteRow, AppNoteNew> {
  static readonly LINES_MAX = 12;
  static readonly LINE_MAX = 200;
  /** 공간마다 사용법 수 */
  static readonly MAX = 500;
  /** 사용법마다 하루에 쌓는 새 판 (큐) */
  static readonly REVISIONS_PER_DAY = 5;
  private static readonly SHAKY_FAILS = 3;
  private readonly drafts: AppNoteRevisionNew[] = [];

  static open(
    spaceId: string,
    place: AppPlace,
    lines: readonly string[],
    note: string,
    now: Date,
  ): AppNote {
    const made = new AppNote(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        ...place,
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
    made.draft(1, lines, 'moda', note, now);
    return made;
  }

  static restore(row: AppNoteRow): AppNote {
    return new AppNote(row);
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

  /** 새 판을 쌓는다. 사람의 것은 그 판으로 고정하고, 큐의 것은 고정한 판이 없을 때만 옮긴다 */
  revise(
    lines: readonly string[],
    by: AppNoteRevisionBy,
    note: string,
    last: number,
    today: number,
    now: Date,
  ): void {
    if (by === 'moda' && this.row.disabled)
      throw new RuleViolation('사람이 끈 사용법은 고치지 못해요').because('disabled');
    if (by === 'moda' && today >= AppNote.REVISIONS_PER_DAY)
      throw new RuleViolation(`사용법마다 하루 ${AppNote.REVISIONS_PER_DAY}판까지예요`).because(
        'revision_limit',
      );
    this.draft(last + 1, lines, by, note, now);
    if (by === 'human' || !this.row.pinned) this.move(last + 1);
    if (by === 'human') this.put('pinned', true);
    this.put('updated_at', now);
  }

  /** 끝난 일 하나를 센다. 이 일로 흔들리기 시작했으면 true (지금 판을 보고 한 것만 최근 다섯에) */
  count(ok: boolean, revision: number | null, now: Date): boolean {
    const was = AppNote.shaky(this.row.recent);
    this.put('uses', this.row.uses + 1);
    if (!ok) this.put('fails', this.row.fails + 1);
    if (revision === this.row.revision)
      this.put('recent', `${this.row.recent}${ok ? 'o' : 'x'}`.slice(-5));
    this.put('updated_at', now);
    return !was && AppNote.shaky(this.row.recent);
  }

  /** 사람이 고른 판으로 고정 (있는 판인지는 서비스가 본다) */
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

  pullRevisions(): AppNoteRevisionNew[] {
    return this.drafts.splice(0);
  }

  static shaky(recent: string): boolean {
    return [...recent].filter((c) => c === 'x').length >= AppNote.SHAKY_FAILS;
  }

  static usable(row: Pick<AppNoteRow, 'disabled' | 'pinned' | 'recent'>): boolean {
    return !row.disabled && (row.pinned || !AppNote.shaky(row.recent));
  }

  private move(revision: number): void {
    this.put('revision', revision);
    this.put('recent', '');
  }

  private draft(
    revision: number,
    lines: readonly string[],
    by: AppNoteRevisionBy,
    note: string,
    now: Date,
  ): void {
    this.drafts.push({
      note_id: this.id,
      revision,
      lines: AppNote.clean(lines),
      by,
      note: note.slice(0, 500),
      created_at: now,
    });
  }

  /** 한 줄에 하나씩, 빈 줄 · 줄 앞의 기호는 뺀다 */
  private static clean(lines: readonly string[]): string[] {
    const out = lines
      .map((l) =>
        l
          .replace(/\s+/g, ' ')
          .replace(/^\s*[-*•·]\s*/, '')
          .trim(),
      )
      .filter(Boolean);
    if (out.length === 0) throw new RuleViolation('사용법을 한 줄 이상 적어 주세요');
    if (out.length > AppNote.LINES_MAX)
      throw new RuleViolation(`사용법은 ${AppNote.LINES_MAX}줄까지예요`);
    if (out.some((l) => l.length > AppNote.LINE_MAX))
      throw new RuleViolation(`한 줄은 ${AppNote.LINE_MAX}자까지예요`);
    return out;
  }
}
