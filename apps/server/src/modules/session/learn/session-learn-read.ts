import { RuleViolation, TableEntity } from '../../platform';
import type { LeftReadRow, NoteReadRow, RuleReadRow } from '../session.tables';

/** 꺼낼 때 모델에게 준 것 */
export interface LearnGiven {
  /** 이번에 읽은 마지막 회차 */
  readonly toN: number;
}

/**
 * 세션 하나를 어디까지 읽었나 (id는 세션의 id). 조용해진 세션을 서버 러너의 빠른 모델이 한 번 읽는 일마다 표가 하나다:
 * 되풀이된 지적(rule_reads, 12장) · 지난 세션의 결론(note_reads, 13장) ·
 * 다른 세션에서 끝난 일(left_reads, 13c장). 공간마다 한 번에 하나만 꺼낸다
 */
export abstract class SessionLearnRead<G extends LearnGiven> extends TableEntity<
  RuleReadRow | NoteReadRow | LeftReadRow
> {
  /** 답이 이만큼 없으면 러너가 멈춘 것으로 보고 다시 큐에 */
  static readonly STALE_MS = 10 * 60_000;
  /** 이만큼 못 풀면 그 회차들은 넘긴다 */
  static readonly TRIES_MAX = 3;

  protected static blank(spaceId: string, sessionId: string, now: Date) {
    return {
      id: sessionId,
      space_id: spaceId,
      to_n: 0,
      state: 'done' as const,
      given: null,
      tries: 0,
      asked_at: null,
      created_at: now,
      updated_at: now,
      version: 1,
    };
  }

  get toN(): number {
    return this.row.to_n;
  }

  /** 꺼낸 지 오래되어 러너가 멈춘 것으로 볼 만한가 */
  staleAt(now: Date): boolean {
    return now.getTime() - this.row.updated_at.getTime() > SessionLearnRead.STALE_MS;
  }

  /** 꺼낸 것. 이미 답했거나 다시 큐로 간 것이면 422 */
  get given(): G {
    if (this.row.state !== 'taken')
      throw new RuleViolation('꺼낸 세션이 아니에요').because('not_taken');
    return this.row.given as G;
  }

  take(given: G, now: Date): void {
    this.put('state', 'taken');
    this.put('given', given);
    this.put('asked_at', now);
    this.put('updated_at', now);
  }

  /** 여기까지 읽었다 (볼 말이 없어 모델에게 묻지 않은 것도) */
  done(toN: number, now: Date): void {
    this.put('to_n', toN);
    this.put('state', 'done');
    this.put('given', null);
    this.put('tries', 0);
    this.put('updated_at', now);
  }

  /** 풀지 못했다: 다시 큐에, 되풀이되면 넘긴다 */
  failed(now: Date): void {
    const { toN } = this.given;
    if (this.row.tries + 1 >= SessionLearnRead.TRIES_MAX) {
      this.done(toN, now);
      return;
    }
    this.put('tries', this.row.tries + 1);
    this.put('state', 'done');
    this.put('given', null);
    this.put('updated_at', now);
  }
}
