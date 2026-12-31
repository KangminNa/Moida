import { Injectable } from '@nestjs/common';
import { Actor, BaseQuery, Database, HubDevices, NotFound } from '../../platform';
import { AgentRepository } from '../agent/agent.repository';
import { Engines } from '../ai/engines';
import { RunnerRepository } from '../runner/runner.repository';
import { TaskEngine } from '../task/task-engine.policy';
import type { Chat } from './chat';
import { ChatRepository } from './chat.repository';
import { ChatOptionsView } from './chat-options.view';

// Moida 앱의 입력 칸에서 고를 수 있는 모델 · 생각 정도 (docs/허브.md). 그 컴퓨터에서 실제로 할 AI의 것을 준다:
// 설정의 AI가 그 컴퓨터에 없으면 거기 로그인된 AI가 하고(TaskEngine.seat), 터미널 세션에서 이은 대화는 그 세션의 AI다.
// 다른 AI가 대신하면 모델은 등급(빠름 · 보통 · 최고)만 넘어가서 등급으로 고른다
@Injectable()
export class ChatOptionsQuery extends BaseQuery {
  private static readonly TIERS = [
    { value: 'fast', label: '빠름' },
    { value: 'normal', label: '보통' },
    { value: 'best', label: '최고' },
  ];

  constructor(
    db: Database,
    private readonly hubDevices: HubDevices,
  ) {
    super(db);
  }

  async get(actor: Actor, chatId: string | null): Promise<ChatOptionsView> {
    actor.assertCan(Actor.HUB);
    const spaceId = actor.requireSpace();
    const hubId = await this.hubDevices.hubOf(actor);
    const chats = new ChatRepository(this.sql);
    const chat = chatId === null ? null : await chats.findById(spaceId, chatId);
    if (chatId !== null && !chat) throw new NotFound('찾을 수 없는 대화예요');
    chat?.assertSender(actor.id, hubId);
    const lead = await new AgentRepository(this.sql).findLead(spaceId);
    const own = lead?.tool ?? Engines.preferred();
    const engine = Engines.of(await this.engineOf(spaceId, hubId, chat, own));
    const { label, efforts, models } = engine.view().toJSON();
    const named = engine.name === own ? (models ?? []).filter((m) => m.value !== '') : [];
    const base = { model: lead?.model ?? '', effort: lead?.effort ?? '' };
    return new ChatOptionsView(
      { name: engine.name, label },
      named.length > 0 ? named : ChatOptionsQuery.TIERS,
      // 대화의 생각 정도는 설정의 AI가 받는 것만 저장된다
      efforts.filter((e) => Engines.of(own).efforts.includes(e)),
      engine.name === own ? base : { model: '', effort: '' },
      chat?.tuning ?? { model: '', effort: '' },
    );
  }

  /** 이 대화를 할 AI: 앞 회차를 한 AI, 새 대화면 그 컴퓨터에서 쓸 수 있는 AI */
  private async engineOf(spaceId: string, hubId: string | null, chat: Chat | null, own: string) {
    const last = chat
      ? (await new ChatRepository(this.sql).previousTurns(chat, spaceId)).at(-1)
      : null;
    if (last) return TaskEngine.effective(last.payload, own);
    const since = TaskEngine.liveSince(new Date());
    const live = await new RunnerRepository(this.sql).liveEngines(spaceId, since, hubId);
    if (live.length === 0 || live.includes(own)) return own;
    return Engines.names().find((name) => live.includes(name)) ?? own;
  }
}
