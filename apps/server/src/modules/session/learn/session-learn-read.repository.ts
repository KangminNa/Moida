import { TableRepository } from '../../platform';
import type { LeftReadRow, NoteReadRow, RuleReadRow } from '../session.tables';
import type { LearnGiven, SessionLearnRead } from './session-learn-read';

type ReadRow = RuleReadRow | NoteReadRow | LeftReadRow;

/** 읽은 자리의 저장소 (rule_reads · note_reads · left_reads). 무엇을 읽는지는 하위 클래스가 정한다 */
export abstract class SessionLearnReadRepository<
  E extends SessionLearnRead<LearnGiven>,
> extends TableRepository<ReadRow, E> {
  /** 하루에 모델에게 묻는 세션 수 (구독 사용량) */
  static readonly DAILY = 100;
  protected readonly noun = '읽은 자리';

  protected abstract open(spaceId: string, sessionId: string, now: Date): E;

  async lockOrOpen(spaceId: string, sessionId: string, now: Date): Promise<E> {
    return (await this.lockOrNull(spaceId, sessionId)) ?? this.open(spaceId, sessionId, now);
  }

  /** 꺼내도 되나: 도는 것이 없고 하루 몫이 남았다. 러너가 멈춰 남은 것은 다시 큐로 */
  async ready(spaceId: string, now: Date): Promise<boolean> {
    const [row] = await this.sql<ReadRow[]>`
      SELECT * FROM ${this.sql(this.tableName)}
       WHERE space_id = ${spaceId} AND state = 'taken' FOR UPDATE`;
    if (row) {
      const taken = this.toEntity(row);
      if (!taken.staleAt(now)) return false;
      taken.failed(now);
      await this.save(taken);
    }
    const day = new Date(now.getTime() - 86_400_000);
    const [asked] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM ${this.sql(this.tableName)}
       WHERE space_id = ${spaceId} AND asked_at >= ${day}`;
    return (asked?.n ?? 0) < SessionLearnReadRepository.DAILY;
  }
}
