import { Injectable } from '@nestjs/common';
import { Actor, BaseService, Database, Forbidden, HubDevices } from '../../platform';
import { AgentEdit } from '../agent/agent-edit';
import { ScheduleRepository } from '../schedule/schedule.repository';
import { Chat } from './chat';
import { ChatRepository } from './chat.repository';
import type { AskAgentInput } from './chat-ask.input';
import { ChatFolderQuery } from './chat-folder.query';
import { ChatProject } from './chat-project.policy';
import { ChatRefsQuery } from './chat-refs.query';
import { ChatResult } from './chat-result.policy';
import { ChatTalk } from './chat-talk';
import { ChatUpdateQuery } from './chat-update.query';
import { AskedView, StoppedAgentView } from './chat-update.view';
import { ChatWithdraw } from './chat-withdraw';

// 기기가 Moda에게 맡기기 (MCP ask_agent): "에이전트에게 맡기기"(delegate) 권한을 받은 기기가 새 대화를 열거나 자기가 연 대화에 잇는다.
// Moida 앱의 기기가 연 대화는 그 컴퓨터에서 하고 (T7), 사람의 Claude Code · Codex가 앱을 거쳐 맡긴 일은 그 폴더나 사본에서 한다 (A2, docs/허브.md 5v).
// 같은 requestId는 한 번만. 기기의 메시지라고 남긴다 (read_url의 기준에 넣지 않게). 결재는 이 길로 하지 못한다
@Injectable()
export class ChatAskService extends BaseService {
  constructor(
    db: Database,
    private readonly updates: ChatUpdateQuery,
    private readonly hubDevices: HubDevices,
    private readonly folders: ChatFolderQuery,
    private readonly refs: ChatRefsQuery,
  ) {
    super(db);
  }

  /**
   * 보내고, wait_seconds를 주면 그 안에 온 이 대화의 답까지 함께 (2026-11-27). 기다림은 트랜잭션 밖이고,
   * 커서는 보내기 전에 잡아 이번 메시지 뒤의 소식만 본다. 답이 늦으면 agent_updates로 이어 받는다
   */
  async askWaiting(actor: Actor, req: AskAgentInput): Promise<AskedView> {
    const after = req.waitSeconds > 0 ? await this.updates.cursorNow(actor) : null;
    const chat = await this.ask(actor, req);
    const answer =
      after === null ? null : await this.updates.answer(actor, chat.id, after, req.waitSeconds);
    return new AskedView(chat.view(), answer);
  }

  /** 앱의 멈춤 (MCP stop_agent, 허브.md 8d): 그 기기가 연 대화나 그 컴퓨터를 향한 대화 하나의 도는 일을 거둔다 */
  async stop(actor: Actor, chatId: string): Promise<StoppedAgentView> {
    actor.assertCan(Actor.DELEGATE);
    if (actor.kind !== 'device' || !actor.id) throw new Forbidden(Actor.DELEGATE);
    const deviceId = actor.id;
    const spaceId = actor.requireSpace();
    const hubId = await this.hubDevices.hubOf(actor);
    return this.transaction(async (tx) => {
      const chat = await new ChatRepository(tx).lock(spaceId, chatId);
      chat.assertSender(deviceId, hubId);
      const how = { approvals: 'pending', card: true } as const;
      await new ChatWithdraw(tx).openWork(spaceId, chat.id, how, new Date());
      return new StoppedAgentView(chat.id);
    });
  }

  private async ask(actor: Actor, req: AskAgentInput): Promise<Chat> {
    actor.assertCan(Actor.DELEGATE);
    if (actor.kind !== 'device' || !actor.id) throw new Forbidden(Actor.DELEGATE);
    return req.chatId === null
      ? this.open(actor, actor.id, req)
      : this.follow(actor, actor.id, req.chatId, req);
  }

  private async open(actor: Actor, deviceId: string, req: AskAgentInput): Promise<Chat> {
    const spaceId = actor.requireSpace();
    const opened = async (chats: ChatRepository) => {
      const before = await chats.findByRequest(spaceId, req.requestId);
      before?.assertSender(deviceId);
      return before;
    };
    // 다시 보낸 말이면 자리를 보지 않는다: 처음 것이 마지막 사본 자리를 썼을 수 있다
    const before = await this.transaction((tx) => opened(new ChatRepository(tx)));
    if (before) return before;
    const now = new Date();
    const hubId = await this.hubDevices.hubOf(actor);
    const place = await this.folders.askedPlace(actor, hubId, req, now);
    const refs = await this.refs.photos(actor, req.images);
    return this.transaction(async (tx) => {
      const same = await opened(new ChatRepository(tx));
      if (same) return same;
      const chat = Chat.open(spaceId, req.requestId, req.message, now, {
        device_id: deviceId,
        target_hub_id: hubId,
        owner_id: actor.ownerId,
        goal: req.goal,
        project: ChatProject.of(req.project),
        deliver: ChatResult.deliverOf(req.deliver),
        // 도구를 거치지 않고 앱에서 바로 한 말
        asked_from: req.from ?? (hubId === null ? null : 'app'),
        kind: hubId === null ? null : req.kind,
        pending_refs: refs.empty ? null : refs.lines,
      });
      chat.aimAt(undefined, place.workDir, now, place.copy);
      const lead = await new AgentEdit(tx, spaceId).lead(now);
      if (req.tuning) chat.tune(req.tuning.model, req.tuning.effort, lead.tool, now);
      await new ChatTalk(tx).start(chat, lead, now, place.rivals);
      return chat;
    });
  }

  private async follow(
    actor: Actor,
    deviceId: string,
    chatId: string,
    { requestId, message, redirect, images, tuning }: AskAgentInput,
  ): Promise<Chat> {
    const now = new Date();
    const refs = await this.refs.photos(actor, images);
    const spaceId = actor.requireSpace();
    const hubId = await this.hubDevices.hubOf(actor);
    return this.transaction(async (tx) => {
      const chat = await new ChatRepository(tx).lock(spaceId, chatId);
      // 이 컴퓨터에서 하는 스케줄의 대화에는 그 앱도 말한다 (8r장): 앞 대화는 이미 이 컴퓨터의 회차에 실렸다
      const here =
        hubId !== null && (await new ScheduleRepository(tx).speaksOn(spaceId, chatId, hubId));
      chat.assertSender(deviceId, here ? hubId : null);
      const talk = new ChatTalk(tx);
      const lead = await talk.partnerOf(chat, now);
      if (tuning) chat.tune(tuning.model, tuning.effort, lead.tool, now);
      const text = { requestId, message, refs, redirect };
      return (await talk.talk(deviceId, chat, lead, text, now, deviceId)).chat;
    });
  }
}
