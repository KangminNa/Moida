import { RuleViolation, type Sql } from '../../platform';
import { AiLoginRepository } from '../ai/ai-login.repository';
import { TaskRefs } from '../task/task-refs.policy';
import { AiPriceRepository } from '../usage/ai-price.repository';
import { RunCost } from '../usage/run-cost.policy';
import { Chat } from './chat';
import { ChatRepository } from './chat.repository';
import { ChatTalk } from './chat-talk';
import { RoomTalkRepository } from './room-talk.repository';
import { RoomTalkView } from './room-talk.view';

// 회원의 대화 (작업장 W3c, docs/작업장.md 14.3): 대화 권한의 회원이 Moda 에이전트와 직접 말한다. 작업 × 회원마다 대화 하나,
// 늘 작업장 범위(room_only)다. 권한 · 예산 · 닫힘은 workshop이 보고 부른다 (platform RoomTalks로 등록, task는 workshop을 모른다).
// 부르는 쪽의 트랜잭션에서 (ChatTalk과 같은 방식)
export class RoomTalk {
  /** 회원 대화의 요청 id 앞부분: talk:<회원>:<회원이 보낸 요청 id> (콘솔 · 기능 패키지의 것과 겹치지 않는다) */
  private static readonly PREFIX = 'talk:';
  static readonly CLOSED = '작업의 대화가 닫혀 있어요';
  static readonly SPENT = '이번 달 대화 예산을 다 썼어요';

  constructor(private readonly tx: Sql) {}

  /** 회원의 말 하나: 대화가 없으면 열고 대표가 맡는다, 있으면 다음 회차나 덧붙인 말. 같은 requestId는 한 번만 */
  async send(
    spaceId: string,
    roomId: string,
    memberId: string,
    requestId: string,
    text: string,
    now: Date,
  ): Promise<void> {
    const talks = new RoomTalkRepository(this.tx);
    await talks.lockTalk(roomId, memberId);
    const id = `${RoomTalk.PREFIX}${memberId}:${requestId}`;
    const chats = new ChatRepository(this.tx);
    if (await chats.findByRequest(spaceId, id)) return;
    const talk = new ChatTalk(this.tx);
    const found = await this.chatOf(spaceId, roomId, memberId, true);
    if (!found) {
      const opening = { room_id: roomId, room_only: true, member_id: memberId };
      await talk.open(Chat.open(spaceId, id, text, now, opening), now);
      return;
    }
    const lead = await talk.partnerOf(found, now);
    const said = { requestId: id, message: text, refs: TaskRefs.of(null) };
    await talk.talk(memberId, found, lead, said, now, null);
  }

  /** 회원이 보는 대화. 아직 없으면 빈 대화. closed: 새 말을 받지 않는 까닭 (workshop이 정한다) */
  async read(
    spaceId: string,
    roomId: string,
    memberId: string,
    closed: string | null,
  ): Promise<RoomTalkView> {
    const chat = await this.chatOf(spaceId, roomId, memberId, false);
    if (!chat) return new RoomTalkView(null, [], closed);
    const lines = await new RoomTalkRepository(this.tx).lines(spaceId, chat.id);
    return new RoomTalkView(chat.id, lines, closed);
  }

  /** 이 작업의 회원 대화들이 이번 달(UTC)에 쓴 돈 (USD micros, 가격을 모르는 실행은 0으로) */
  async spent(spaceId: string, roomId: string, now: Date): Promise<number> {
    const since = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const [rows, prices] = await Promise.all([
      new RoomTalkRepository(this.tx).costSince(spaceId, roomId, since),
      new AiPriceRepository(this.tx).rowsOf(spaceId),
    ]);
    const total = RunCost.total(rows, prices);
    return total.apiKeyMicros + total.subscriptionMicros;
  }

  /**
   * 회원 대화의 일이 더 써도 되는가 (하위 작업을 맡길 때, TaskRoomQuery): 예산이 없으면(닫힘) talk_closed,
   * 이번 달에 다 썼으면 talk_budget (422). 도는 일은 끝까지 간다
   */
  async assertBudget(spaceId: string, roomId: string, budget: number | null, now: Date) {
    if (budget === null) throw new RuleViolation(RoomTalk.CLOSED).because('talk_closed');
    if ((await this.spent(spaceId, roomId, now)) >= budget)
      throw new RuleViolation(RoomTalk.SPENT).because('talk_budget');
  }

  /** API 키로 로그인한 엔진이 있는가 (회원 대화의 일은 그 엔진으로만 돈다, 원칙 9) */
  async keyReady(spaceId: string): Promise<boolean> {
    return (await new AiLoginRepository(this.tx).apiKeyTools(spaceId)).length > 0;
  }

  private chatOf(spaceId: string, roomId: string, memberId: string, lock: boolean) {
    return new ChatRepository(this.tx).memberTalk(spaceId, roomId, memberId, lock);
  }
}
