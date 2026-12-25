import { Conflict, type HubFolders, type Sql } from '../../platform';
import { PartCopies } from '../task/part-copies';
import { Task } from '../task/task';
import type { Chat } from './chat';
import { ChatRival, type RivalOption } from './chat-rival.policy';
import { ChatRivalRepository } from './chat-rival.repository';

// 회차 하나를 후보 여럿에게 맡긴다 (O4b, docs/허브.md 5t). 부르는 쪽의 트랜잭션에서 쓴다 (대화를 잠근 뒤)
export class ChatRivals {
  private static readonly OLD_APP =
    '후보에게 맡기려면 이 컴퓨터의 Moida 앱을 새 버전으로 올려야 해요';

  constructor(
    private readonly folders: HubFolders,
    private readonly options: readonly RivalOption[] = [],
  ) {}

  /** 회차를 넣기 전에: 스스로 일하지 않고 고르기를 기다리게 한다 */
  hold(turn: Task, now: Date): void {
    turn.declare((p) => ChatRival.asked(p, this.options));
    turn.waitFor(now, ChatRival.WAIT);
  }

  /**
   * 후보마다 사본과 일을 만든다. 세션의 사본이 아직이면 그대로 두고, 준비됐을 때 다시 부른다 (ChatCopyService).
   * 이미 만들었으면 아무것도 하지 않는다
   */
  async open(tx: Sql, chat: Chat, now: Date): Promise<void> {
    const store = new ChatRivalRepository(tx);
    const turn = await store.rivalTurn(chat.spaceId, chat.id, chat.turns);
    if (turn?.wait_reason !== ChatRival.WAIT) return;
    const base = await store.baseOf(turn.id);
    if (base === null || (await store.rivalRows(turn.id)).length > 0) return;
    const able = await this.folders.canSplit(base.hubId);
    // 배포 뒤 그 앱이 아직 붙지 않았다: 이벤트가 다시 온다
    if (able === null) throw new Conflict('연결되지 않은 컴퓨터예요').because('offline');
    // 옛 앱이면 다시 와도 같다: 까닭과 함께 끝낸다
    if (!able) return this.lose(tx, chat, ChatRivals.OLD_APP, now);
    const copies = new PartCopies(tx, this.folders);
    const options = ChatRival.of(turn.payload)?.options ?? [];
    for (const [i, option] of options.entries()) {
      const fields = {
        kind: turn.kind,
        agent_id: turn.agent_id,
        parent_id: turn.id,
        depth: turn.depth + 1,
        priority: turn.priority,
        runs_on: turn.runs_on,
        title: ChatRival.nameOf(option),
        instruction: turn.instruction,
        payload: ChatRival.payloadOf(turn.payload, option, options.length),
      };
      const child = Task.open(turn.space_id, `rival:${turn.id}:${i + 1}`, fields, now);
      await copies.insert(turn.id, child, now);
    }
  }

  /** 아직 후보를 만들지 못한 회차를 까닭과 함께 끝낸다 (세션의 사본을 만들지 못했다) */
  async lose(tx: Sql, chat: Chat, error: string | null, now: Date): Promise<void> {
    const store = new ChatRivalRepository(tx);
    const found = await store.rivalTurn(chat.spaceId, chat.id, chat.turns);
    if (found?.wait_reason !== ChatRival.WAIT) return;
    const turn = await store.lockById(found.id);
    if (!turn?.open || (await store.rivalRows(found.id)).length > 0) return;
    turn.resume(ChatRival.WAIT);
    turn.fail(error ?? '세션의 사본을 만들지 못했어요', now);
    await store.save(turn);
  }
}
