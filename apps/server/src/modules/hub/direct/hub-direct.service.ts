import { Injectable } from '@nestjs/common';
import { type Actor, ChangeSignal, Database } from '../../platform';
import { HubLinks } from '../link/hub-links';
import type { HubDirectInput } from './hub-direct.input';

// 앱이 알린 직접 연 세션 (docs/허브.md 5p-4). DB에 쓰지 않아 트랜잭션이 없다 (HubSessionsService와 같은 자리).
// 앱이 끊기면 HubLinks가 함께 버리고, 그때의 웹 신호는 허브의 끊김(Hub.SIGNAL)이 보낸다
@Injectable()
export class HubDirectService {
  /** 자주 바뀐다: 허브 목록까지 다시 읽지 않게 주제를 따로 둔다 */
  static readonly SIGNAL = 'hub.direct';

  constructor(
    private readonly db: Database,
    private readonly links: HubLinks,
  ) {}

  async note(actor: Actor, hubId: string, input: HubDirectInput): Promise<void> {
    this.links.noteDirect(hubId, input.items);
    await ChangeSignal.send(this.db.sql, [
      new ChangeSignal(actor.requireSpace(), HubDirectService.SIGNAL, hubId),
    ]);
  }
}
