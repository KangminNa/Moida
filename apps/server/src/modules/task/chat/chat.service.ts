import { Injectable } from '@nestjs/common';
import {
  Actor,
  BaseService,
  Conflict,
  Database,
  Forbidden,
  HubDevices,
  Idempotency,
  LibraryQuery,
  SystemActor,
  type VersionInput,
} from '../../platform';
import { AgentRepository } from '../agent/agent.repository';
import { Approval } from '../approval/approval';
import { ApprovalRepository } from '../approval/approval.repository';
import { OutputQuery } from '../output/output.query';
import { ProjectQuery } from '../project/project.query';
import { ProjectStart } from '../project/project-start';
import { ScheduleRepository } from '../schedule/schedule.repository';
import { SkillQuery } from '../skill/skill.query';
import { Task } from '../task/task';
import { TaskRepository } from '../task/task.repository';
import { type RefPick, TaskRefs } from '../task/task-refs.policy';
import { Chat } from './chat';
import type {
  ArrangeChatInput,
  AskAgentInput,
  CreateChatInput,
  SendChatInput,
  TuneChatInput,
} from './chat.input';
import { ChatRepository } from './chat.repository';
import { ChatFolderQuery } from './chat-folder.query';
import { ChatHistory } from './chat-history.policy';
import { ChatMine } from './chat-mine';
import { ChatProject } from './chat-project.policy';
import { ChatResult } from './chat-result.policy';
import { ChatTakeoverQuery } from './chat-takeover.query';
import { ChatTalk } from './chat-talk';
import { ChatUpdateQuery } from './chat-update.query';
import { AskedView } from './chat-update.view';
import { ChatWithdraw } from './chat-withdraw';

// 대화 쓰기: 관리자(콘솔), 그리고 "에이전트에게 맡기기" 권한을 받은 기기(MCP ask_agent, 자기가 연 대화만). 대화와 회차 작업은 함께 바뀌어야 해서 같은 트랜잭션에서 쓴다 (목표 실행과 같은 이유).
// 대화 줄을 잠그고 앞 회차를 읽어서, 동시에 두 메시지를 보내도 회차는 하나만 생긴다 (둘째는 그 회차에 덧붙인 말이 된다, 2차 1-1).
// 상대(에이전트)는 잠그지 않는다: 바뀐 상대(팀원으로 옮김 · 멈춤 · 삭제)는 다음 메시지에서 걸린다.
// O-2 (2026-11-18): 상대는 늘 공간의 대표 (AgentEdit.lead, 없으면 만든다). 새 대화는 열 때 대표가 첫 회차를 맡고,
// O-2 전에 배정을 기다리던 대화는 다음 말에서 대표가 맡는다 (partnerOf). 승인 뒤 이어서는 continueAfter
@Injectable()
export class ChatService extends BaseService {
  private static readonly CONTINUE = 'chat_continue';

  constructor(
    db: Database,
    private readonly skills: SkillQuery,
    private readonly library: LibraryQuery,
    private readonly outputs: OutputQuery,
    private readonly updates: ChatUpdateQuery,
    private readonly projects: ProjectQuery,
    private readonly hubDevices: HubDevices,
    private readonly folders: ChatFolderQuery,
    private readonly takeovers: ChatTakeoverQuery,
  ) {
    super(db);
  }

  /** 새 대화와 첫 메시지: 대표가 맡아 첫 회차를 연다 (O-2). 같은 requestId는 처음 만든 대화 */
  async create(actor: Actor, req: CreateChatInput): Promise<Chat> {
    actor.assertPerson();
    const spaceId = actor.requireSpace();
    const refs = await this.refsOf(actor, req.refs);
    // 대화의 프로젝트 (docs/운영.md 13.2): 고른 것은 이 공간의 보관하지 않은 프로젝트여야 한다
    if (req.projectId !== null) await this.projects.assertLive(actor, req.projectId);
    const now = new Date();
    const place = await this.folders.placeFor(actor, req.target, req, now);
    const taken = await this.takeovers.openingOf(actor, req.takeover);
    return this.transaction(async (tx) => {
      const before = await new ChatRepository(tx).findByRequest(spaceId, req.requestId);
      if (before) return before;
      // 대화는 프로젝트 없이 시작한다 (2026-12-09): 프로젝트는 관리자가 "프로젝트로 열기"를 누를 때 (ProjectOfferService.open)
      const chat = Chat.open(spaceId, req.requestId, req.message, now, {
        goal: req.goal,
        project: ChatProject.of(req.project),
        deliver: ChatResult.deliverOf(req.deliver),
        pending_refs: refs.empty ? null : refs.lines,
        project_id: req.projectId,
        target_hub_id: req.target,
        owner_id: actor.ownerId,
        ...taken,
      });
      chat.aimAt(undefined, place.workDir, now, place.copy);
      return new ChatTalk(tx).open(chat, now, place.rivals);
    });
  }

  /**
   * 메시지 하나 = 다음 회차 작업 (끝나지 않은 회차가 있으면 덧붙인 말).
   * 같은 requestId를 다시 보내면 그대로 (본 version이 낡았어도)
   */
  async send(actor: Actor, req: SendChatInput): Promise<Chat> {
    actor.assertPerson();
    const spaceId = actor.requireSpace();
    const now = new Date();
    const refs = await this.refsOf(actor, req.refs);
    const rivals = await this.folders.rivalsFor(actor, req);
    return this.transaction(async (tx) => {
      const chat = await ChatMine.lock(tx, actor, req.id);
      chat.assertSender(null);
      const seen = chat.agentId === null ? undefined : req.version; // 맡으면(partnerOf) 판이 오른다
      const talk = new ChatTalk(tx);
      const lead = await talk.partnerOf(chat, now, req.version);
      const text = { ...req, refs, rivals };
      return (await talk.talk(actor.id ?? spaceId, chat, lead, text, now, null, seen)).chat;
    });
  }

  /**
   * MCP ask_agent: "에이전트에게 맡기기"(delegate) 권한을 받은 기기(내 컴퓨터의 AI 도구)가 서버 팀(대표)에 메시지를 보낸다.
   * chatId가 없으면 새 대화(목표 · 프로젝트와 함께), 있으면 그 기기가 연 대화에 이어 보낸다.
   * 같은 requestId는 한 번만. 기기의 메시지라고 남긴다 (read_url의 기준에 넣지 않게). 결재는 이 길로 하지 못한다
   */
  /**
   * MCP ask_agent: 보내고, wait_seconds를 주면 그 안에 온 이 대화의 답까지 함께 (2026-11-27). 기다림은 트랜잭션 밖이고,
   * 커서는 보내기 전에 잡아 이번 메시지 뒤의 소식만 본다. 답이 늦으면 agent_updates로 이어 받는다
   */
  async askWaiting(actor: Actor, req: AskAgentInput): Promise<AskedView> {
    const after = req.waitSeconds > 0 ? await this.updates.cursorNow(actor) : null;
    const chat = await this.ask(actor, req);
    const answer =
      after === null ? null : await this.updates.answer(actor, chat.id, after, req.waitSeconds);
    return new AskedView(chat.view(), answer);
  }

  async ask(actor: Actor, req: AskAgentInput): Promise<Chat> {
    actor.assertCan(Actor.DELEGATE);
    if (actor.kind !== 'device' || !actor.id) throw new Forbidden(Actor.DELEGATE);
    const deviceId = actor.id;
    const spaceId = actor.requireSpace();
    const now = new Date();
    // 허브 앱이 연 대화는 그 컴퓨터에서 한다 (T7, docs/허브.md 8d장)
    const hubId = req.chatId === null ? await this.hubDevices.hubOf(actor) : null;
    if (req.chatId === null) await this.folders.assertAim(actor, hubId);
    return this.transaction(async (tx) => {
      const chats = new ChatRepository(tx);
      if (req.chatId === null) {
        const before = await chats.findByRequest(spaceId, req.requestId);
        before?.assertSender(deviceId);
        if (before) return before;
        const chat = Chat.open(spaceId, req.requestId, req.message, now, {
          device_id: deviceId,
          target_hub_id: hubId,
          owner_id: actor.ownerId,
          goal: req.goal,
          project: ChatProject.of(req.project),
          deliver: ChatResult.deliverOf(req.deliver),
        });
        return new ChatTalk(tx).open(chat, now);
      }
      const chat = await chats.lock(spaceId, req.chatId);
      chat.assertSender(deviceId);
      const talk = new ChatTalk(tx);
      const lead = await talk.partnerOf(chat, now);
      const { requestId, message, redirect } = req;
      const text = { requestId, message, refs: TaskRefs.of(null), redirect };
      return (await talk.talk(deviceId, chat, lead, text, now, deviceId)).chat;
    });
  }

  /** 대화의 모델 · 생각 강도 (2026-11-15 B). 맡은 대화에만: 강도는 대표의 도구가 받는 것만 */
  async tune(actor: Actor, req: TuneChatInput): Promise<Chat> {
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const chats = new ChatRepository(tx);
      const chat = await ChatMine.lock(tx, actor, req.id, req.version);
      chat.assertSender(null);
      const agent = await new AgentRepository(tx).load(spaceId, chat.partnerId);
      chat.tune(req.model, req.effort, agent.tool, new Date());
      if (req.stopMode !== null) chat.stopAt(req.stopMode);
      const hubId = req.targetHub === undefined ? chat.view().toJSON().targetHubId : req.targetHub;
      if (req.targetHub !== undefined) await this.folders.assertAim(actor, req.targetHub);
      // 작업 폴더 (L1): 고른 컴퓨터의 파일 쓰기 권한이 덮어야 한다
      const workDir =
        req.workDir === undefined
          ? undefined
          : await this.folders.checked(actor, hubId, req.workDir);
      chat.aimAt(req.targetHub, workDir, new Date());
      if (req.targetHub !== undefined || workDir !== undefined) {
        // 기다리는 일도 함께 옮긴다 (M2: 꺼진 컴퓨터의 일을 서버로, O2: 사본을 기다리던 일을 원본으로)
        const tasks = new TaskRepository(tx);
        for (const task of await tasks.lockOpenInChat(spaceId, chat.id))
          if (task.runOn(req.targetHub, chat.place)) await tasks.save(task);
      }
      await chats.save(chat);
      return chat;
    });
  }

  /** 대화 관리 (Moida 2 S6): 이름 바꾸기 · 고정. 연 사람만, 휴지통의 대화는 404 */
  async arrange(actor: Actor, req: ArrangeChatInput): Promise<Chat> {
    const spaceId = actor.requireSpace();
    return this.transaction(async (tx) => {
      const chats = new ChatRepository(tx);
      const chat = await ChatMine.lock(tx, actor, req.id, req.version);
      chat.assertSender(null);
      const now = new Date();
      chat.arrange(req.title, req.pinned, now);
      await chats.save(chat);
      const { projectId } = chat.view().toJSON();
      if (req.title !== null && projectId)
        await new ProjectStart(tx).rename(spaceId, projectId, req.title, now);
      return chat;
    });
  }

  /** 관리자가 대화를 멈춘다 (2차 2단계): 도는 일(회차 · 덧붙인 말의 답 · 검토와 그 아래)과 기다리는 결재 · 결과 카드를 모두 취소 */
  async stop(actor: Actor, req: VersionInput): Promise<Chat> {
    actor.assertPerson();
    const spaceId = actor.requireSpace();
    const now = new Date();
    return this.transaction(async (tx) => {
      const chat = await new ChatRepository(tx).lock(spaceId, req.id);
      // 관리자는 팀원의 대화도 멈출 수 있다 (O5a)
      if (!actor.canManage()) actor.assertOwns(chat.ownerId);
      chat.assertVersion(req.version);
      await new ChatWithdraw(tx).openWork(
        spaceId,
        chat.id,
        { approvals: 'pending', card: true },
        now,
      );
      return chat;
    });
  }

  /**
   * 그 컴퓨터의 사람이 멈춤 단축키를 눌렀다 (이벤트 hub.computer.halted, H4h): 그 컴퓨터를 향한 대화의 도는 일을 관리자의 멈춤처럼 거둔다.
   * 대화마다 트랜잭션 하나 (두 번 불려도 거둘 것이 없으면 그대로)
   */
  async haltAimedAt(spaceId: string, hubId: string): Promise<void> {
    const ids = await this.transaction((tx) => new ChatRepository(tx).openAimedAt(spaceId, hubId));
    for (const id of ids)
      await this.transaction(async (tx) => {
        await new ChatRepository(tx).lock(spaceId, id);
        const how = { approvals: 'pending', card: true } as const;
        await new ChatWithdraw(tx).openWork(spaceId, id, how, new Date());
      });
  }

  /**
   * 휴지통으로 (2026-11-19 휴지통 A): 멈추기처럼 도는 일 · 기다리는 결재 · 결과 카드를 취소하고 목록에서 뺀다.
   * 이 대화로 보내는 자동화가 있으면 409 (자동화가 휴지통의 대화에 회차를 보내지 않게, 자동화를 먼저 바꾼다)
   */
  async trash(actor: Actor, req: VersionInput): Promise<Chat> {
    const spaceId = actor.requireSpace();
    const now = new Date();
    return this.transaction(async (tx) => {
      const chats = new ChatRepository(tx);
      const chat = await ChatMine.lock(tx, actor, req.id, req.version);
      if (chat.trashed) return chat;
      if (await new ScheduleRepository(tx).boundToChat(spaceId, chat.id))
        throw new Conflict(
          '이 대화로 보내는 자동화가 있어요. 자동화를 바꾼 뒤에 휴지통으로 보내요',
        );
      await new ChatWithdraw(tx).openWork(
        spaceId,
        chat.id,
        { approvals: 'pending', card: true },
        now,
      );
      chat.trash(now);
      await chats.save(chat);
      return chat;
    });
  }

  /** 휴지통에서 꺼낸다. 멈춘 일은 다시 돌지 않는다 (다음 메시지부터 이어서) */
  async restore(actor: Actor, req: VersionInput): Promise<Chat> {
    return this.transaction(async (tx) => {
      const chats = new ChatRepository(tx);
      const chat = await ChatMine.lock(tx, actor, req.id, req.version);
      if (!chat.trashed) return chat;
      chat.trash(null);
      await chats.save(chat);
      return chat;
    });
  }

  /**
   * 결과 카드를 수정 요청 · 반려한 뒤 (ChatCardHandler): 도는 일을 멈추고, 수정 요청이면 관리자의 메모를 다음 회차로 보낸다.
   * 두 번 불려도 같다 (다음 회차는 카드의 id로 한 번만)
   */
  async closeByCard(actor: Actor, spaceId: string, cardId: string): Promise<void> {
    SystemActor.require(actor);
    const now = new Date();
    await this.transaction(async (tx) => {
      const card = await new ApprovalRepository(tx).findIn(spaceId, cardId);
      if (!card?.isCard) return;
      const revise = card.status === Approval.REVISION_REQUESTED;
      if (!revise && card.status !== Approval.REJECTED) return;
      const chat = await new ChatRepository(tx).lock(spaceId, card.targetId);
      await new ChatWithdraw(tx).openWork(
        spaceId,
        chat.id,
        { approvals: 'pending', card: true },
        now,
      );
      if (!revise) return;
      if (!card.note) return;
      const agent = await new AgentRepository(tx).load(spaceId, chat.partnerId);
      const text = { requestId: `card:${card.id}`, message: card.note, refs: TaskRefs.of(null) };
      await new ChatTalk(tx).talk(actor.id ?? spaceId, chat, agent, text, now, null);
    });
  }

  /**
   * 승인 뒤 이어서 (O-2, ChatContinueHandler): 끝난(done) 작업이 대표가 continue로 올린 설정 바꾸기를 승인받아 적용한 일이면
   * 그 대화에 회차 하나를 연다 (지시문 틀 setting-continue, payload.chat.fixBy 'setting'). 적용이 실패했거나(작업 실패)
   * 대화를 멈췄으면(작업 취소) 열지 않는다. 결재마다 한 번 (Idempotency), 두 번 불려도 같다
   */
  async continueAfter(actor: Actor, spaceId: string, taskId: string): Promise<void> {
    SystemActor.require(actor);
    const prompts = await this.skills.prompts(actor, spaceId);
    const now = new Date();
    await this.transaction(async (tx) => {
      const chats = new ChatRepository(tx);
      const approval = await new ApprovalRepository(tx).continuedBy(taskId);
      const place = approval ? await chats.placeOf(taskId) : null;
      if (!approval || place?.status !== Task.DONE || place.space_id !== spaceId) return;
      const once = new Idempotency(tx, spaceId, `continue:${approval.id}`, ChatService.CONTINUE);
      if (await once.previous()) return;
      const chat = await chats.lock(spaceId, place.chat_id);
      if (chat.trashed) return;
      const lead = await new AgentRepository(tx).load(spaceId, chat.partnerId);
      const message = prompts.fill('setting-continue', { change: approval.settingLine });
      const previous = await chats.previousTurns(chat, spaceId);
      const note = `승인한 설정 적용 · ${approval.settingLine}`.slice(0, Chat.NOTE_MAX);
      const turn = chat.continueAfter(
        lead,
        ChatHistory.turnOf(place),
        { message, note },
        previous,
        now,
      );
      if (turn) {
        await chats.save(chat);
        await new TaskRepository(tx).insertOnce(turn);
      }
      await once.remember({ chatId: chat.id, taskId: turn?.id ?? null });
    });
  }

  /** 고른 참조를 보관함으로 확인하고 사진인 결과물을 적는다 (트랜잭션 밖에서, 관리자만). 없으면 빈 참조 */
  private async refsOf(actor: Actor, picks: readonly RefPick[]): Promise<TaskRefs> {
    if (picks.length === 0) return TaskRefs.of(null);
    const [found, images] = await Promise.all([
      this.library.describe(actor, TaskRefs.idsOf(picks)),
      this.outputs.imageIds(actor, TaskRefs.outputIdsOf(picks)),
    ]);
    return TaskRefs.resolve(picks, found, images);
  }
}
