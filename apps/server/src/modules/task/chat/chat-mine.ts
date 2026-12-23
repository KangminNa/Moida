import type { Actor, Sql } from '../../platform';
import type { Chat } from './chat';
import { ChatRepository } from './chat.repository';

// biome-ignore lint/complexity/noStaticOnlyClass: 대화의 주인 확인 한 곳. ChatService의 쓰기가 함께 쓴다
export class ChatMine {
  /** 내가 연 대화를 잠근다 (O5a, docs/팀.md). 남의 대화는 403 not_mine, version을 주면 본 판도 맞아야 한다 */
  static async lock(tx: Sql, actor: Actor, id: string, version?: number): Promise<Chat> {
    actor.assertPerson();
    const chat = await new ChatRepository(tx).lock(actor.requireSpace(), id);
    actor.assertOwns(chat.ownerId);
    if (version !== undefined) chat.assertVersion(version);
    return chat;
  }
}
