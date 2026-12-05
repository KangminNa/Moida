import {
  BaseEntity,
  Conflict,
  DomainEvent,
  type PublishProgress,
  RuleViolation,
  TableEntity,
} from '../../platform';
import type { PublishNew, PublishRow } from '../workshop.tables';
import { PublishView } from './publish.view';

// 발행 계획 하나 (작업장 W4c, docs/작업장.md 15.3): 결과물 버전 하나를 바깥 대상(첫 대상은 구독 메일의 흐름 하나)에 보낼 계획.
//   pending → approved(대상이 받음: sent_ref · 받는 사람 수) · rejected · withdrawn(올린 사람 · 관리자가 거둠)
// 관리자만 정하고(원칙 7: 늘 승인), 보낼 곳(place)도 관리자가 고른다: 구독 흐름은 구독한 사람의 검색어라 관리자에게만 보인다.
// 한 번만 정하고, 본문(버전 · 제목 · 첫 문단)은 바꾸지 않으며 지우지 않는다 (원칙 2, DB 트리거도)
export class Publish extends TableEntity<PublishRow, PublishNew> {
  static readonly CHANGED = 'workshop.publish.changed';
  static readonly SUBJECT_MAX = 120;
  static readonly INTRO_MAX = 1000;
  static readonly NOTE_MAX = 1000;
  /** 지금 받는 대상 (platform Publishers의 이름) */
  static readonly TARGET = 'letter';

  static open(
    fields: { spaceId: string; roomId: string; itemId: string; itemVersionId: string },
    by: [PublishRow['by_kind'], string | null],
    engine: string | null,
    subject: string,
    intro: string,
    requestId: string,
    now: Date,
  ): Publish {
    const title = subject.trim();
    if (title.length < 1 || title.length > Publish.SUBJECT_MAX)
      throw new RuleViolation(`제목은 1~${Publish.SUBJECT_MAX}자예요`).because('publish_subject');
    const lead = intro.trim();
    if (lead.length > Publish.INTRO_MAX)
      throw new RuleViolation(`첫 문단은 ${Publish.INTRO_MAX}자까지예요`).because('publish_intro');
    const publish = new Publish(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        room_id: fields.roomId,
        item_id: fields.itemId,
        item_version_id: fields.itemVersionId,
        target: Publish.TARGET,
        place: null,
        place_label: null,
        subject: title,
        intro: lead,
        by_kind: by[0],
        by_id: by[1],
        engine,
        request_id: requestId,
        created_at: now,
      },
      true,
    );
    publish.changed();
    return publish;
  }

  static restore(row: PublishRow): Publish {
    return new Publish(row);
  }

  get roomId(): string {
    return this.row.room_id;
  }

  get itemVersionId(): string {
    return this.row.item_version_id;
  }

  get target(): string {
    return this.row.target;
  }

  /** 미리 고른 곳 (없으면 승인할 때 관리자가 고른다) */
  get place(): string | null {
    return this.row.place;
  }

  get subject(): string {
    return this.row.subject;
  }

  get intro(): string {
    return this.row.intro;
  }

  /** 관리자가 계획에 미리 고른 곳 (올릴 때) */
  aim(place: string, label: string): void {
    this.assertPending();
    this.put('place', place);
    this.put('place_label', label);
  }

  /** 승인: 대상이 받은 것을 함께 적는다 */
  approve(
    place: string,
    label: string,
    ref: string,
    readers: number,
    note: string | null,
    now: Date,
  ): void {
    this.assertPending();
    this.put('place', place);
    this.put('place_label', label);
    this.put('sent_ref', ref);
    this.put('readers', readers);
    this.put('note', Publish.note(note));
    this.put('state', 'approved');
    this.put('decided_at', now);
    this.changed();
  }

  reject(note: string | null, now: Date): void {
    this.assertPending();
    this.put('note', Publish.note(note));
    this.put('state', 'rejected');
    this.put('decided_at', now);
    this.changed();
  }

  /** 거두기: 올린 사람(같은 쓴 사람)이나 관리자만 */
  withdraw(by: readonly [string, string | null], owner: boolean, now: Date): boolean {
    if (!owner && (this.row.by_kind !== by[0] || this.row.by_id !== by[1])) return false;
    this.assertPending();
    this.put('state', 'withdrawn');
    this.put('decided_at', now);
    this.changed();
    return true;
  }

  /** owner false면 보낼 곳(구독 흐름의 이름)을 싣지 않는다 */
  view(owner: boolean, progress: PublishProgress | null = null): PublishView {
    return new PublishView(this.row, progress, owner);
  }

  private assertPending(): void {
    if (this.row.state !== undefined && this.row.state !== 'pending')
      throw new Conflict('이미 정한 계획이에요').because('publish_decided');
  }

  private changed(): void {
    this.record(
      new DomainEvent(Publish.CHANGED, 1, this.row.space_id, {
        publishId: this.id,
        roomId: this.row.room_id,
        state: this.row.state ?? 'pending',
      }),
    );
  }

  private static note(note: string | null): string | null {
    const text = note?.trim() ?? '';
    if (text.length > Publish.NOTE_MAX)
      throw new RuleViolation(`메모는 ${Publish.NOTE_MAX}자까지예요`).because('publish_note');
    return text === '' ? null : text;
  }
}
