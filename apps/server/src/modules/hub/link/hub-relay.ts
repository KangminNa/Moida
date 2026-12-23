import { Injectable } from '@nestjs/common';
import { ChangeSignal, ChangeStream, Database, type Sql } from '../../platform';

// 앱의 연결은 서버(api) 프로세스에만 있다 (HubLinks는 메모리). 이벤트를 받는 에이전트(worker)가 앱에 보낼 것을 만들면
// 표에 남기고 여기로 알리고, 연결을 쥔 프로세스가 그 표에서 읽어 보낸다 (2026-12-23). 신호에는 내용이 없다
@Injectable()
export class HubRelay {
  private static readonly SIGNAL = 'hub.waiting';

  constructor(
    private readonly db: Database,
    private readonly changes: ChangeStream,
  ) {}

  /** 그 컴퓨터에 보낼 것이 표에 있다. 트랜잭션을 넘기면 커밋될 때 알린다 */
  async call(spaceId: string, hubId: string, sql: Sql = this.db.sql): Promise<void> {
    await ChangeSignal.send(sql, [new ChangeSignal(spaceId, HubRelay.SIGNAL, hubId)]);
  }

  /** 이 프로세스에 연결된 허브로 보낼 것이 생기면 부른다. 돌려준 함수로 그만 받는다 */
  listen(hubId: string, wake: () => void): Promise<() => void> {
    return this.changes.subscribe(
      (signal) => {
        if (signal.topic === HubRelay.SIGNAL && signal.id === hubId) wake();
      },
      () => {},
    );
  }
}
