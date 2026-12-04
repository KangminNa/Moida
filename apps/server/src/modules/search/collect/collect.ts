import { BaseEntity, Conflict, DomainEvent, TableEntity } from '../../platform';
import type { CollectNew, CollectRow } from '../search.tables';
import { CollectView } from './collect.view';

// 수집 (search.collects, docs/검색.md 13e · 17장): 칸(또는 카테고리가 없는 질문 열쇠) 하나를 리서처 에이전트가 한 번 모으는 일.
// collecting → done(finish_collect) · failed(1시간). search는 task를 모르므로 열 때 일 요청 이벤트(kind search_collect)를
// 같은 트랜잭션에 남긴다. payload의 collectId가 작업 토큰의 읽기 허락이 되어 그 토큰은 이 수집 하나에만 닿는다.
// 한 수집이 넣는 카드는 CARDS_MAX장까지 (save_card가 센다)
export class Collect extends TableEntity<CollectRow, CollectNew> {
  static readonly KIND = 'search_collect';
  static readonly CARDS_MAX = 30;
  static readonly LIMIT_MS = 60 * 60_000;
  /** 요청 글은 사람이 기다리는 일, 매일 수집은 뒤에서 도는 일 */
  private static readonly PRIORITY = { request: 5, daily: -4 } as const;

  static open(
    fields: {
      spaceId: string;
      topicId: string | null;
      key: string;
      q: string;
      reading: Readonly<Record<string, unknown>>;
      why: CollectRow['why'];
      slot: string;
    },
    now: Date,
  ): Collect {
    const collect = new Collect(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        topic_id: fields.topicId,
        key: fields.key,
        q: fields.q,
        reading: { ...fields.reading },
        why: fields.why,
        slot: fields.slot,
        status: 'collecting',
        task_id: null,
        cards: 0,
        note: '',
        created_at: now,
        finished_at: null,
      },
      true,
    );
    collect.record(
      new DomainEvent('task.task.requested', 1, fields.spaceId, {
        requestId: `search-collect:${collect.id}`,
        kind: Collect.KIND,
        title: `검색 자료 모으기: ${fields.q.slice(0, 60)}`,
        instruction: `검색 수집 일 하나를 해요. collect_id: ${collect.id}`,
        payload: { collectId: collect.id },
        priority: Collect.PRIORITY[fields.why],
      }),
    );
    return collect;
  }

  static restore(row: CollectRow): Collect {
    return new Collect(row);
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get topicId(): string | null {
    return this.row.topic_id;
  }

  get status(): CollectRow['status'] {
    return this.row.status;
  }

  overdue(now: Date): boolean {
    return (
      this.row.status === 'collecting' &&
      now.getTime() - this.row.created_at.getTime() > Collect.LIMIT_MS
    );
  }

  /** 아직 모으는 중이어야 한다 (끝났거나 시간이 지났으면 409) */
  assertCollecting(now: Date): void {
    if (this.row.status !== 'collecting' || this.overdue(now))
      throw new Conflict('이미 끝난 수집이에요');
  }

  /** 맡은 일을 적는다 (처음 한 번) */
  takenBy(taskId: string): void {
    if (this.row.task_id === null) this.put('task_id', taskId);
  }

  /** 마친다: 넣은 카드 수 · 한 줄 메모. 새 칸이면 그 칸에 잇는다 */
  finish(cards: number, note: string, topicId: string | null, now: Date): void {
    this.assertCollecting(now);
    this.put('cards', cards);
    this.put('note', note.slice(0, 500));
    if (this.row.topic_id === null && topicId !== null) this.put('topic_id', topicId);
    this.put('status', 'done');
    this.put('finished_at', now);
  }

  /** 시간 안에 끝나지 않음 (그사이 넣은 카드는 남는다) */
  expire(cards: number, now: Date): void {
    this.put('cards', cards);
    this.put('note', '시간 안에 끝나지 않았어요');
    this.put('status', 'failed');
    this.put('finished_at', now);
  }

  view(): CollectView {
    return new CollectView(this.row);
  }
}
