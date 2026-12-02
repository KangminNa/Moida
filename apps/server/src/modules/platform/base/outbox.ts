import type { Sql } from './database';
import type { DomainEvent } from './event';
import { EventCatalog } from './event-catalog';
import { Trace } from './trace';

/**
 * 무언가 바뀌었다는 신호 (Postgres NOTIFY). 트랜잭션 안에서 보내면 커밋할 때 전달되고, 취소되면 사라진다.
 * 내용은 담지 않는다: 화면은 신호를 받고 REST로 다시 읽고, 러너는 다음 조회에서 찾는다.
 */
export class ChangeSignal {
  static readonly CHANNEL = 'moida_changes';

  constructor(
    readonly spaceId: string,
    readonly topic: string,
    readonly id: string,
  ) {}

  static async send(tx: Sql, signals: readonly ChangeSignal[]): Promise<void> {
    if (signals.length === 0) return;
    const payloads = signals.map((s) => JSON.stringify(s));
    await tx`SELECT pg_notify(${ChangeSignal.CHANNEL}, p) FROM unnest(${payloads}::text[]) AS p`;
  }

  static parse(payload: string): ChangeSignal {
    const v = JSON.parse(payload) as { spaceId: string; topic: string; id: string };
    return new ChangeSignal(v.spaceId, v.topic, v.id);
  }
}

// 이벤트를 호출한 쪽의 트랜잭션 안에서 platform.outbox에 남기고 변경 신호를 보낸다.
// 데이터 변경과 이벤트 기록이 함께 커밋되거나 함께 취소된다.
// 에이전트를 깨우는 신호는 따로 보낸다: 변경 신호에는 실행 기록도 섞여 있어 에이전트가 헛돌게 된다.
// 지금 하는 일의 추적 번호(Trace: 요청 번호, 에이전트에서는 그 이벤트의 번호)를 trace_id에 적어 에이전트까지 잇는다 (리팩토링 R1).
export class Outbox {
  static readonly CHANNEL = 'moida_outbox';
  /** 마감 작업을 깨우는 신호의 앞부분 (`due:<작업 이름>`). 빈 신호는 outbox를 비우라는 뜻이다 */
  static readonly DUE = 'due:';

  /**
   * 이벤트를 남기는 같은 트랜잭션에서 함께 할 일 (이름 → 할 일). 같은 이름을 다시 등록하면 바꾼다.
   * platform의 알림(notice/)이 쓴다: 모듈이 정한 이벤트에서 알림을 만든다. base는 누가 듣는지 모른다
   */
  private static readonly listeners = new Map<
    string,
    (tx: Sql, events: readonly DomainEvent[]) => Promise<void>
  >();

  static listen(
    name: string,
    listener: (tx: Sql, events: readonly DomainEvent[]) => Promise<void>,
  ): void {
    Outbox.listeners.set(name, listener);
  }

  constructor(private readonly tx: Sql) {}

  async publish(events: readonly DomainEvent[]): Promise<void> {
    if (events.length === 0) return;
    for (const event of events) EventCatalog.check(event);
    for (const listener of Outbox.listeners.values()) await listener(this.tx, events);
    const trace = Trace.current();
    const rows = events.map((e) => ({
      space_id: e.spaceId,
      topic: e.name,
      payload: { v: e.version, ...e.data },
      trace_id: trace,
    }));
    const saved = await this.tx`
      INSERT INTO platform.outbox ${this.tx(rows, 'space_id', 'topic', 'payload', 'trace_id')}
      RETURNING id`;
    await ChangeSignal.send(
      this.tx,
      events.map(
        (e, i) => new ChangeSignal(e.spaceId, e.name, Outbox.subjectOf(e, String(saved[i]?.id))),
      ),
    );
    await this.poke();
  }

  /** 에이전트에게 outbox를 비우라고 알린다 (빈 신호). 이벤트를 남기거나, 멈춘 이벤트를 다시 시도하게 돌린 트랜잭션에서 */
  async poke(): Promise<void> {
    await this.tx`SELECT pg_notify(${Outbox.CHANNEL}, '')`;
  }

  /**
   * 마감 작업을 깨운다 (리팩토링 2단계 worker 정책): 이벤트 없이 다음 마감을 바꾸는 쓰기가 같은 트랜잭션에서 부른다.
   * 커밋될 때 에이전트에게 전달되고 취소되면 사라진다. 에이전트는 그 작업을 바로 돌려 다음에 깰 시각을 다시 잰다
   */
  async wake(jobName: string): Promise<void> {
    await this.tx`SELECT pg_notify(${Outbox.CHANNEL}, ${Outbox.DUE + jobName})`;
  }

  /** 화면이 알아볼 id: 이벤트의 주인공(내용에서 처음 나오는 `…Id` 값), 없으면 outbox 행 번호 */
  private static subjectOf(event: DomainEvent, rowId: string): string {
    const found = Object.entries(event.data).find(
      ([key, value]) => key.endsWith('Id') && typeof value === 'string',
    );
    return found ? String(found[1]) : rowId;
  }
}
