import { BaseEntity, RuleViolation, TableEntity } from '../../platform';
import type { AppNoteQueueKind, AppNoteQueueNew, AppNoteQueueRow } from '../hub.tables';
import type { AppPlace } from './app-place.policy';

/** 앱이 보낸 자취의 한 차례: 무엇을 하려고 무엇을 했나 (친 글과 받는 사람은 앱이 이미 뺐다) */
export interface TrailTurn {
  readonly say: string;
  readonly acts: readonly {
    readonly kind: string;
    readonly key?: string;
    readonly on?: string;
    /** 창에서 그 자리 (왼쪽 위 …, V5c) */
    readonly where?: string;
    readonly failed?: string;
  }[];
}

/** 앱이 끝낸 일 하나 */
export interface TrailEnd {
  readonly scriptId: string;
  readonly ok: boolean;
  /** 중간에 막힌 적이 있는가 */
  readonly stuck: boolean;
  readonly noteRevision: number | null;
  /** Moda가 고른 기능 카드의 이름과 판. 고르지 않았으면 빈 글자와 null (V5c) */
  readonly feature: string;
  readonly featureRevision: number | null;
  readonly turns: number;
  readonly ms: number;
  readonly trail: readonly TrailTurn[];
}

// 화면을 보며 한 일 하나의 자취 (hub.app_note_queue, V3b, docs/허브.md 5r장). 일마다 한 줄이고 지우지 않는다.
// recovered · broken · new는 큐에 서서 서버 러너의 빠른 모델이 새로 안 것을 정리하고, used · failed는 세기만 한다
export class AppTrail extends TableEntity<AppNoteQueueRow, AppNoteQueueNew> {
  /** 꺼낸 뒤 이만큼 답이 없으면 다시 큐로 */
  static readonly STALE_MS = 10 * 60 * 1000;
  /** 이보다 짧게 끝난 일은 배울 것이 없다 */
  static readonly TURNS_MIN = 3;
  /** 카드를 고르지 않고 해낸 일을 배우는 수: 자리마다 하루에 */
  static readonly NEW_PER_DAY = 5;

  static note(
    spaceId: string,
    hubId: string,
    place: AppPlace,
    end: TrailEnd,
    kind: AppNoteQueueKind,
    now: Date,
  ): AppTrail {
    const queued = kind !== 'used' && kind !== 'failed';
    return new AppTrail(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        hub_id: hubId,
        script_id: end.scriptId,
        ...place,
        kind,
        note_revision: end.noteRevision,
        feature: end.feature,
        feature_revision: end.featureRevision,
        turns: end.turns,
        ms: end.ms,
        trail: end.trail,
        state: queued ? 'queued' : 'done',
        created_at: now,
        settled_at: queued ? null : now,
      },
      true,
    );
  }

  static restore(row: AppNoteQueueRow): AppTrail {
    return new AppTrail(row);
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get place(): AppPlace {
    const { os, app, site } = this.row;
    return { os, app, site };
  }

  get scriptId(): string {
    return this.row.script_id;
  }

  /** 누른 자리에 적혀 있던 글들 */
  get labels(): string[] {
    const trail = this.row.trail as TrailEnd['trail'];
    return trail.flatMap((t) => t.acts.flatMap((a) => (a.on ? [a.on] : [])));
  }

  take(now: Date): void {
    if (this.row.state !== 'queued') throw new RuleViolation('큐에 있는 것만 꺼내요');
    this.put('state', 'working');
    this.put('taken_at', now);
  }

  requeue(): void {
    this.put('state', 'queued');
    this.put('taken_at', null);
  }

  /** 새 판을 남겼다. revision은 사용법의 판 (기능 카드만 바뀌었으면 null) */
  kept(revision: number | null, note: string, now: Date): void {
    this.settle('done', note, now);
    this.put('result_revision', revision);
  }

  /** 남기지 않았다 (새로 안 것이 없음 · 답의 모양이 틀림 · 규칙에 막힘) */
  skipped(note: string, now: Date): void {
    this.settle('skipped', note, now);
  }

  private settle(state: 'done' | 'skipped', note: string, now: Date): void {
    if (this.row.state !== 'working')
      throw new RuleViolation('꺼낸 것에만 답해요').because('not_working');
    this.put('state', state);
    this.put('result_note', note.slice(0, 500));
    this.put('settled_at', now);
  }
}
