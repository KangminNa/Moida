import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseQuery,
  Database,
  HubRepos,
  NotFound,
  PastSessions,
  RuleViolation,
} from '../../platform';
import type { ChatRow } from '../task.tables';
import { ChatHistory } from './chat-history.policy';
import type { ChatOpening } from './chat-place.policy';
import { ChatTakenQuery } from './chat-taken.query';
import type { Takeover, TakeoverInput, TakeoverSource } from './chat-takeover.input';
import {
  type TakeoverCode,
  type TakeoverFromRow,
  type TakeoverHead,
  TakeoverLinksView,
  type TakeoverTurn,
  TakeoverView,
} from './chat-takeover.view';

/** 원본 하나: 보일 것과, 그 코드가 있는 자리 */
type Source = {
  head: TakeoverHead;
  turns: readonly TakeoverTurn[];
  place: { hubId: string | null; path: string; branch: string | null } | null;
};

// 세션 이어받기 (O5c 2026-12-23, docs/팀.md 8장): 이어받기 전에 보는 카드와, 새 대화를 열기 전의 확인.
// 세션은 팀 모두가 읽어서(O5a) 주인에게 묻지 않는다. 원본은 바뀌지 않고, 주인의 컴퓨터에는 올라간 만큼의 수만 묻는다
@Injectable()
export class ChatTakeoverQuery extends BaseQuery {
  /** 카드에 싣는 회차 수 */
  private static readonly TURNS = 100;
  /** 이어받은 대화의 줄 수 */
  private static readonly TAKERS = 20;
  /** 사람이 직접 쓴 세션이 지금 일하는 중인지는 알 수 없어서, 마지막 줄이 이만큼 가까우면 그렇다고 본다 */
  private static readonly FRESH_MS = 5 * 60_000;

  constructor(
    db: Database,
    private readonly taken: ChatTakenQuery,
    private readonly past: PastSessions,
    private readonly repos: HubRepos,
  ) {
    super(db);
  }

  async card(actor: Actor, { source }: TakeoverInput): Promise<TakeoverView> {
    actor.assertPerson();
    const { head, turns, place } = await this.sourceOf(actor, source);
    return new TakeoverView(head, turns, place && (await this.codeOf(place)));
  }

  /** 새 대화에 적을 칸 (Chat.open). 끝나지 않은 회차면 422 turn_open */
  async openingOf(
    actor: Actor,
    take: Takeover | null,
  ): Promise<Pick<ChatOpening, 'taken_chat_id' | 'taken_session_id' | 'taken_turn'>> {
    if (take === null) return {};
    actor.assertPerson();
    const { turns } = await this.sourceOf(actor, take, take.turn);
    const turn = turns.find((t) => t.n === take.turn);
    if (!turn) throw new RuleViolation('없는 회차예요').because('turn_missing');
    if (!turn.done)
      throw new RuleViolation('아직 끝나지 않은 회차예요. 끝난 회차를 골라 주세요').because(
        'turn_open',
      );
    return {
      taken_chat_id: take.chatId,
      taken_session_id: take.sessionId,
      taken_turn: take.turn,
    };
  }

  /** 무엇을 이어받았고 누가 이어받았는가 */
  async links(actor: Actor, { source }: TakeoverInput): Promise<TakeoverLinksView> {
    actor.assertPerson();
    const spaceId = actor.requireSpace();
    const { chatId, sessionId } = source;
    const by = await this.sql<TakeoverFromRow[]>`
      SELECT id AS chat_id, NULL::uuid AS session_id, title, owner_id, taken_turn AS turn
        FROM task.chats
       WHERE space_id = ${spaceId} AND deleted_at IS NULL
         AND ${chatId === null ? this.sql`taken_session_id = ${sessionId}` : this.sql`taken_chat_id = ${chatId}`}
       ORDER BY created_at DESC, id DESC LIMIT ${ChatTakeoverQuery.TAKERS}`;
    if (chatId === null) return new TakeoverLinksView(null, by);
    const [from] = await this.sql<TakeoverFromRow[]>`
      SELECT c.taken_chat_id AS chat_id, c.taken_session_id AS session_id, c.taken_turn AS turn,
             s.title, s.owner_id
        FROM task.chats c LEFT JOIN task.chats s ON s.id = c.taken_chat_id
       WHERE c.space_id = ${spaceId} AND c.id = ${chatId} AND c.taken_turn IS NOT NULL`;
    if (!from?.session_id) return new TakeoverLinksView(from ?? null, by);
    const head = await this.past.open.nameOf(spaceId, from.session_id);
    const named = { title: head?.title ?? null, owner_id: head?.ownerId ?? null };
    return new TakeoverLinksView({ ...from, ...named }, by);
  }

  /** at: 그 회차만 볼 때 */
  private sourceOf(actor: Actor, source: TakeoverSource, at?: number): Promise<Source> {
    return source.chatId === null
      ? this.sessionOf(actor, source.sessionId, at)
      : this.chatOf(actor, source.chatId, at);
  }

  private async chatOf(actor: Actor, id: string, at?: number): Promise<Source> {
    const spaceId = actor.requireSpace();
    const [chat] = await this.sql<ChatRow[]>`
      SELECT * FROM task.chats WHERE space_id = ${spaceId} AND id = ${id} AND deleted_at IS NULL`;
    if (!chat) throw new NotFound('대화를 찾을 수 없어요');
    const count = at === undefined ? ChatTakeoverQuery.TURNS : 1;
    const turns = await this.taken.turns(spaceId, id, at ?? chat.turns, count);
    const folder = chat.work_dir ?? null;
    return {
      head: {
        chatId: id,
        sessionId: null,
        title: chat.title,
        ownerId: chat.owner_id,
        working: turns.at(-1)?.done === false,
      },
      turns: turns.map(ChatTakeoverQuery.lineOf),
      place:
        folder === null
          ? null
          : {
              hubId: chat.target_hub_id,
              path: chat.work_path ?? folder,
              branch: chat.workspace_id ? chat.work_branch : null,
            },
    };
  }

  private async sessionOf(actor: Actor, id: string, at?: number): Promise<Source> {
    const desk = this.past.open;
    const head = await desk.head(actor, id);
    const last = at ?? head.turns;
    const count = at === undefined ? ChatTakeoverQuery.TURNS : 1;
    const turns = await desk.turns(id, last, count, ChatHistory.TITLE_MAX * 4);
    const fresh = Date.now() - (head.lastAt?.getTime() ?? 0) < ChatTakeoverQuery.FRESH_MS;
    return {
      head: {
        chatId: null,
        sessionId: id,
        title: head.title ?? '제목 없음',
        ownerId: head.ownerId,
        working: fresh,
      },
      turns: turns.map((t) =>
        ChatTakeoverQuery.lineOf({ ...t, done: t.n < head.turns || t.answer !== '' }),
      ),
      place: head.cwd
        ? {
            hubId:
              head.deviceId &&
              (await this.repos.open.ofDevice(actor.requireSpace(), head.deviceId)),
            path: head.cwd,
            branch: head.branch,
          }
        : null,
    };
  }

  private async codeOf(place: NonNullable<Source['place']>): Promise<TakeoverCode> {
    const { hubId, path, branch } = place;
    const ship = hubId === null ? null : await this.repos.open.shipOf(hubId, path, branch);
    const folder = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
    return { hubId, folder, branch, ship };
  }

  private static lineOf(t: { n: number; at: Date | null; ask: string; done: boolean }) {
    const ask = ChatHistory.firstLine(t.ask, ChatHistory.TITLE_MAX);
    return { n: t.n, at: t.at, ask, done: t.done };
  }
}
