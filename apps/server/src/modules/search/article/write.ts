import { BaseEntity, Conflict, DomainEvent, TableEntity } from '../../platform';
import { QuotaRules } from '../quota/quota.policy';
import type { WriteNew, WriteRow } from '../search.tables';
import { WriteView } from './article.view';

// 글 일 (search.writes, docs/검색.md 13b): Moda 에이전트에게 맡긴 쓰기 하나의 상태. writing → done · failed.
// search는 task를 모르므로 열 때 일 요청 이벤트(task.task.requested, kind search_write)를 같은 트랜잭션에 남긴다 (신고 검토와 같은 길).
// 담당은 비운다: task-kinds.json의 agent lead로 대표(Moda)가 맡는다. 주인의 구독 엔진에서도 돈다 (2026-12-04 S4, 기획서 결정 기록).
// payload의 writeId는 작업 토큰의 읽기 허락이 되어(reads) 그 토큰은 이 글 일 하나에만 닿는다.
// 10분 안에 끝나지 않으면 failed로 보고, 검사에 두 번 떨어져도 failed
export class Write extends TableEntity<WriteRow, WriteNew> {
  static readonly KIND = 'search_write';
  static readonly TRIES_MAX = 2;
  /** 사람이 기다리는 일: 대화의 일과 같은 줄 */
  private static readonly PRIORITY = 10;

  static open(
    fields: {
      spaceId: string;
      key: string;
      populationHash: string;
      baseArticleId: string | null;
      readerId: string | null;
    },
    now: Date,
  ): Write {
    const write = new Write(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        key: fields.key,
        population_hash: fields.populationHash,
        mode: fields.baseArticleId === null ? 'new' : 'diff',
        base_article_id: fields.baseArticleId,
        reader_id: fields.readerId,
        status: 'writing',
        tries: 0,
        error: '',
        article_id: null,
        created_at: now,
        finished_at: null,
      },
      true,
    );
    const diff = fields.baseArticleId !== null;
    write.record(
      new DomainEvent('task.task.requested', 1, fields.spaceId, {
        requestId: `search-write:${write.id}`,
        kind: Write.KIND,
        title: `검색 글 ${diff ? '고치기' : '쓰기'}: ${fields.key.slice(0, 60)}`,
        instruction: `검색 글 일 하나를 써요. write_id: ${write.id}`,
        payload: { writeId: write.id },
        priority: Write.PRIORITY,
      }),
    );
    return write;
  }

  static restore(row: WriteRow): Write {
    return new Write(row);
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get key(): string {
    return this.row.key;
  }

  get populationHash(): string {
    return this.row.population_hash;
  }

  get readerId(): string | null {
    return this.row.reader_id;
  }

  get status(): WriteRow['status'] {
    return this.row.status;
  }

  get articleId(): string | null {
    return this.row.article_id;
  }

  get baseArticleId(): string | null {
    return this.row.base_article_id;
  }

  /** 시간이 지난 writing인가 */
  overdue(now: Date): boolean {
    return (
      this.row.status === 'writing' &&
      now.getTime() - this.row.created_at.getTime() > QuotaRules.WRITE_MS
    );
  }

  /** 시간 안에 끝나지 않음 */
  expire(now: Date): void {
    this.end('failed', '시간 안에 끝나지 않았어요', now);
  }

  /** 아직 쓰는 중이어야 한다 (끝났거나 시간이 지났으면 409) */
  assertWriting(now: Date): void {
    if (this.row.status !== 'writing' || this.overdue(now))
      throw new Conflict('이미 끝난 글 일이에요');
  }

  /** 검사에 떨어짐: 한 번 더 받고, 두 번째면 failed */
  miss(problem: string, now: Date): void {
    const tries = this.row.tries + 1;
    this.put('tries', tries);
    this.put('error', problem.slice(0, 500));
    if (tries >= Write.TRIES_MAX) this.end('failed', problem, now);
  }

  finish(articleId: string, now: Date): void {
    this.put('article_id', articleId);
    this.end('done', '', now);
  }

  view(): WriteView {
    return new WriteView(this.row);
  }

  private end(status: 'done' | 'failed', error: string, now: Date): void {
    this.put('status', status);
    this.put('error', error.slice(0, 500));
    this.put('finished_at', now);
  }
}
