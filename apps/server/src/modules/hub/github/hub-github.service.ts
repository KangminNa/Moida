import { Injectable } from '@nestjs/common';
import { type Actor, ChangeSignal, Conflict, Database } from '../../platform';
import { HubQuery } from '../computer/hub.query';
import { HubLinks } from '../link/hub-links';
import { GithubBoard } from './github-board';
import type { HubGithubPressInput, HubGithubStateInput } from './hub-github.input';
import { HubGithubQuery } from './hub-github.query';
import type { HubGithubView } from './hub-github.view';

// 웹에서 고른 저장소를 그 컴퓨터의 앱이 받는다 (2026-12-30, docs/허브.md 5d-8). 서버는 누른 것을 넘기고 앱이 알린 모습을 보일 뿐이다:
// 코드도 GitHub 로그인도 서버를 지나가지 않는다. DB에 쓰지 않아 트랜잭션이 없다 (HubSessionsService와 같은 자리).
// 허용은 그 컴퓨터의 앱이 묻는다. Moda는 누르지 못한다 (assertPerson)
@Injectable()
export class HubGithubService {
  /** 받는 동안 자주 바뀐다: 허브 목록까지 다시 읽지 않게 주제를 따로 둔다 */
  static readonly SIGNAL = 'hub.github';
  /** 앱은 누름마다 바로 답한다. 이만큼 답이 없으면 이 일을 모르는 옛 앱이다 */
  private static readonly ANSWER_MS = 5000;

  constructor(
    private readonly db: Database,
    private readonly query: HubQuery,
    private readonly links: HubLinks,
    private readonly board: GithubBoard,
    private readonly read: HubGithubQuery,
  ) {}

  async press(actor: Actor, input: HubGithubPressInput): Promise<HubGithubView> {
    actor.assertPerson();
    const { hubId, press } = input;
    await this.query.gateOf(actor, hubId);
    const answered = this.board.next(hubId, HubGithubService.ANSWER_MS);
    if (!this.links.send(hubId, 'github.press', press))
      throw new Conflict('연결되지 않은 컴퓨터예요').because('offline');
    if (!(await answered))
      throw this.links.online(hubId)
        ? new Conflict('이 컴퓨터의 Moida 앱을 업데이트해 주세요').because('old_app')
        : new Conflict('연결되지 않은 컴퓨터예요').because('offline');
    return this.read.view(actor, hubId);
  }

  /** 앱의 github.state */
  async note(actor: Actor, hubId: string, input: HubGithubStateInput): Promise<void> {
    if (!this.links.online(hubId)) return;
    // 서버가 다시 떠 앞의 목록이 없다: 처음부터 다시 받는다
    if (!this.board.put(hubId, input)) {
      this.links.send(hubId, 'github.press', { do: 'look' });
      return;
    }
    await ChangeSignal.send(this.db.sql, [
      new ChangeSignal(actor.requireSpace(), HubGithubService.SIGNAL, hubId),
    ]);
  }

  /** 끊긴 컴퓨터의 것은 버린다. 그 사이 새 연결이 왔으면 둔다 */
  left(hubId: string): void {
    if (!this.links.online(hubId)) this.board.drop(hubId);
  }
}
