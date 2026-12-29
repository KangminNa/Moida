import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Conflict,
  Database,
  HubDevices,
  HubFolders,
  NotFound,
  RuleViolation,
  type Sql,
} from '../../platform';
import { ApprovalRepository } from '../approval/approval.repository';
import { PartCopies } from '../task/part-copies';
import type { Task } from '../task/task';
import type { Chat } from './chat';
import { ChatRepository } from './chat.repository';
import type { PickRivalInput, RivalTurnInput } from './chat-rival.input';
import { ChatRival, type RivalRow } from './chat-rival.policy';
import { ChatRivalQuery } from './chat-rival.query';
import { ChatRivalRepository } from './chat-rival.repository';
import type { AppRivalsView, ChatRivalsView } from './chat-rival.view';
import { ChatUpdates } from './chat-update.policy';
import { RivalChecks } from './rival-checks.policy';

// 후보 고르기 (O4b 2026-12-23, docs/허브.md 5t). 고르는 것은 관리자뿐이다: 웹과 Moida 앱의 화면에서 누른 것만 받고 Moda에게는 길이 없다.
// 고른 것만 세션의 사본에 합치고, 나머지는 멈추고 브랜치만 남긴 채 폴더를 치운다. 잠그는 순서는 대화 → 회차 → 후보
@Injectable()
export class ChatRivalService extends BaseService {
  private static readonly NONE = '후보를 모두 쓰지 않았어요';
  private static readonly READY = '후보가 모두 끝났어요. 하나를 골라 주세요';

  constructor(
    db: Database,
    private readonly folders: HubFolders,
    private readonly query: ChatRivalQuery,
    private readonly hubDevices: HubDevices,
  ) {
    super(db);
  }

  /** 하나를 고르거나(taskId) 모두 쓰지 않는다(null). 같은 것을 다시 고르면 그대로 */
  async pick(actor: Actor, req: PickRivalInput): Promise<Chat> {
    actor.assertOwner();
    return this.choose(actor.requireSpace(), req, (chat) => chat.assertSender(null));
  }

  /** 앱의 비교 탭에서 (MCP pick_rival): 그 앱이 열었거나 그 컴퓨터를 향한 대화만 */
  async pickInApp(actor: Actor, req: PickRivalInput): Promise<AppRivalsView> {
    ChatRival.assertApp(actor);
    const hubId = await this.hubDevices.hubOf(actor);
    await this.choose(actor.requireSpace(), req, (chat) => chat.assertSender(actor.id, hubId));
    return this.query.ofApp(actor, req.id);
  }

  private choose(
    spaceId: string,
    req: PickRivalInput,
    assertMine: (chat: Chat) => void,
  ): Promise<Chat> {
    const now = new Date();
    return this.transaction(async (tx) => {
      const chats = new ChatRepository(tx);
      const chat = await chats.lock(spaceId, req.id);
      assertMine(chat);
      const store = new ChatRivalRepository(tx);
      const found = await store.rivalTurn(spaceId, req.id, req.turn);
      const turn = found && (await store.lockById(found.id));
      if (!found || !turn) throw new NotFound('후보를 맡긴 회차가 아니에요');
      const before = ChatRival.of(found.payload)?.picked;
      if (before === req.taskId) return chat;
      if (before !== undefined)
        throw new Conflict('이미 다른 후보를 골랐어요').because('already_picked');
      if (!turn.open) throw new Conflict('이미 끝난 회차예요').because('already_ended');
      turn.assertVersion(req.version);
      const rows = await store.rivalRows(found.id);
      const chosen = rows.find((r) => r.id === req.taskId) ?? null;
      if (req.taskId !== null) {
        if (!chosen) throw new NotFound('이 회차의 후보가 아니에요');
        if (!ChatRival.ready(chosen))
          throw new RuleViolation('끝낸 후보만 고를 수 있어요').because('rival_not_done');
        if (!this.folders.splits(chosen.runs_on ?? ''))
          throw new Conflict('연결되지 않은 컴퓨터예요').because('offline');
      }
      turn.declare((p) => ChatRival.picked(p, req.taskId));
      await this.drop(tx, store, rows, req.taskId, now);
      if (chosen === null) ChatRivalService.end(turn, ChatRivalService.NONE, now);
      else if (!(await new PartCopies(tx, this.folders).gather([chosen], false)))
        throw new Conflict('이 세션의 폴더에서 다른 일이 돌고 있어요').because('workspace_busy');
      await store.save(turn);
      return chat;
    });
  }

  /** 끝낸 후보들의 테스트를 모두 다시 돌린다 (O4c, docs/허브.md 5u). 고르기 전, 후보가 다 끝났을 때만 */
  async recheck(actor: Actor, req: RivalTurnInput): Promise<ChatRivalsView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const [ask, parentId] = await this.transaction(async (tx) => {
      const store = new ChatRivalRepository(tx);
      const turn = await store.rivalTurn(spaceId, req.id, req.turn);
      if (!turn) throw new NotFound('후보를 맡긴 회차가 아니에요');
      const rows = await store.rivalRows(turn.id);
      RivalChecks.assertAgain(turn, rows);
      const ask = RivalChecks.of(rows);
      return [ask, ask.parentId] as const;
    });
    await this.folders.assertChecks(actor, parentId);
    await this.transaction((tx) =>
      new ChatRivalRepository(tx).tell(spaceId, RivalChecks.TOPIC, ask),
    );
    return this.query.get(actor, req);
  }

  /**
   * 후보나 회차, 후보의 사본이 바뀌었다 (PartCopyHandler): 고른 것을 다 합쳤으면 그 답으로 회차를 끝내고,
   * 모두 실패했으면 회차도 실패로, 다 끝났으면 고르라고 한 번 알린다. 회차를 멈췄으면 사본을 치운다. 두 번 불려도 같다
   */
  async settle(spaceId: string, taskId: string): Promise<void> {
    const now = new Date();
    await this.transaction(async (tx) => {
      const store = new ChatRivalRepository(tx);
      const root = await store.rivalRoot(taskId);
      if (root === null) return;
      const chats = new ChatRepository(tx);
      const chat = await chats.lock(spaceId, root.chat_id);
      const turn = await store.lockById(root.id);
      const found = await store.rivalTurn(spaceId, root.chat_id, root.turn);
      if (!turn || !found) return;
      const rows = await store.rivalRows(root.id);
      const picked = ChatRival.of(found.payload)?.picked;
      if (!turn.open) return this.drop(tx, store, rows, picked ?? null, now);
      const chosen = rows.find((r) => r.id === picked);
      if (chosen) {
        const answer = ChatRival.answer(chosen, rows);
        if (answer === null) return;
        ChatRivalService.end(turn, answer, now);
        return store.save(turn);
      }
      if (rows.length === 0 || rows.some((r) => ChatRival.open(r))) return;
      if (rows.some((r) => ChatRival.ready(r))) {
        if (await chats.hasUpdate(root.id, ChatUpdates.QUESTION)) return;
        const line = { kind: ChatUpdates.QUESTION, text: ChatRivalService.READY } as const;
        await store.tell(spaceId, RivalChecks.TOPIC, RivalChecks.of(rows));
        chat.settled(line, root.id, turn.agentId, now);
        return chats.save(chat);
      }
      await this.drop(tx, store, rows, null, now);
      const why = rows.map((r) => `${r.title}: ${ChatRival.errorOf(r.result) ?? '멈춤'}`);
      turn.resume(ChatRival.WAIT);
      turn.fail(`후보가 모두 실패했어요\n${why.join('\n')}`, now);
      await store.save(turn);
    });
  }

  /** 고르지 않은 후보: 도는 일과 그 승인을 거두고 사본을 치운다 */
  private async drop(
    tx: Sql,
    store: ChatRivalRepository,
    rows: readonly RivalRow[],
    keep: string | null,
    now: Date,
  ): Promise<void> {
    const approvals = new ApprovalRepository(tx);
    const copies = new PartCopies(tx, this.folders);
    const halt = RivalChecks.halt(rows, keep);
    if (halt) await store.tell(halt.spaceId, RivalChecks.TOPIC, halt.ask);
    for (const row of rows.filter((r) => r.id !== keep)) {
      const task = await store.lockById(row.id);
      if (task?.open) {
        task.cancel(now);
        await store.save(task);
        const waiting = await approvals.lockPending(row.id);
        waiting?.cancel();
        if (waiting) await approvals.save(waiting);
      }
      await copies.pass(row);
    }
  }

  private static end(turn: Task, text: string, now: Date): void {
    turn.resume(ChatRival.WAIT);
    turn.finish({ text }, now);
  }
}
