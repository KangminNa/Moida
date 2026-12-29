import { Injectable } from '@nestjs/common';
import { type Actor, ChangeSignal, ChatTargets, Database, TeamPeople } from '../../platform';
import { HubLinks } from '../link/hub-links';
import { directEditors } from './direct-editors';
import type { DirectWorkSaid, HubDirectInput } from './hub-direct.input';
import { HubDirectQuery } from './hub-direct.query';
import type { DirectWork, Overlap } from './hub-direct.view';
import { OverlapPolicy } from './overlap.policy';

// 앱이 알린 직접 연 세션 (docs/허브.md 5p-4)과 고친 파일 (5p-6). DB에 쓰지 않아 트랜잭션이 없다 (HubSessionsService와 같은 자리).
// 앱이 끊기면 HubLinks가 함께 버리고, 그때의 웹 신호는 허브의 끊김(Hub.SIGNAL)이 보낸다
@Injectable()
export class HubDirectService {
  /** 자주 바뀐다: 허브 목록까지 다시 읽지 않게 주제를 따로 둔다 */
  static readonly SIGNAL = 'hub.direct';
  /** 앱 하나에 알리는 수 (protocol.v1의 direct.overlap) */
  private static readonly TELL_MAX = 50;

  constructor(
    private readonly db: Database,
    private readonly links: HubLinks,
    private readonly query: HubDirectQuery,
    private readonly chats: ChatTargets,
    private readonly people: TeamPeople,
  ) {}

  async note(actor: Actor, hubId: string, input: HubDirectInput): Promise<void> {
    const works = input.works && (await this.chatsOf(actor.requireSpace(), hubId, input.works));
    this.links.noteDirect(hubId, { items: input.items, works });
    await this.tell(actor);
    await ChangeSignal.send(this.db.sql, [
      new ChangeSignal(actor.requireSpace(), HubDirectService.SIGNAL, hubId),
    ]);
  }

  /** 연결이 끊긴 컴퓨터와 겹쳤던 앱들에 지금 것을 */
  async left(actor: Actor): Promise<void> {
    await this.tell(actor);
  }

  /** 앱마다 자기 세션과 겹친 것. 이름을 다 읽은 뒤의 셈과 보내기는 한 번에 한다: 나중에 온 소식이 늘 이긴다 */
  private async tell(actor: Actor): Promise<void> {
    const hubs = await this.query.hubs(actor);
    if (hubs.length === 0) return;
    const names = await this.people.of(actor);
    const nameOf = (ownerId: string | null) =>
      names.nameOf(ownerId)?.replace(/\(나\)$/, '') ?? '다른 사람';
    const found = OverlapPolicy.find(directEditors(hubs, (id) => this.links.directOf(id)));
    for (const { id } of hubs) {
      const own = found.filter((o) => o.mine.hubId === id).slice(0, HubDirectService.TELL_MAX);
      this.links.sendOverlaps(
        id,
        own.map((o) => HubDirectService.said(o, nameOf)),
      );
    }
  }

  private static said(
    { id, mine, other, kind, files, at, working }: Overlap,
    nameOf: (ownerId: string | null) => string,
  ): object {
    const name = mine.ownerId === other.ownerId ? null : nameOf(other.ownerId);
    return {
      ...{ id, kind, files, at: at.toISOString() },
      mine: { session: mine.session, chatId: mine.chatId },
      other: { name, tool: other.tool, computer: other.hub, working },
    };
  }

  /** 그 컴퓨터에서 하는 대화의 일만. 앞에서 찾은 것은 다시 묻지 않는다 */
  private async chatsOf(
    spaceId: string,
    hubId: string,
    said: readonly DirectWorkSaid[],
  ): Promise<DirectWork[]> {
    const known = new Map(this.links.directOf(hubId)?.works?.map((w) => [w.taskId, w.chatId]));
    const works: DirectWork[] = [];
    for (const work of said) {
      const chatId =
        known.get(work.taskId) ?? (await this.chatOf(spaceId, hubId, work.taskId)) ?? null;
      if (chatId) works.push({ ...work, chatId });
    }
    return works;
  }

  private async chatOf(spaceId: string, hubId: string, taskId: string): Promise<string | null> {
    const host = await this.chats.hostOf(spaceId, taskId);
    return host?.runsOn === hubId ? host.chatId : null;
  }
}
