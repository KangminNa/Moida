import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, HubDevices, HubFolders, NotFound } from '../../platform';
import { Engines } from '../ai/engines';
import { RunnerRepository } from '../runner/runner.repository';
import { PartCopy } from '../task/part-copy.policy';
import { TaskEngine } from '../task/task-engine.policy';
import { PlanUsageRepository } from '../usage/plan-usage.repository';
import { ChatRepository } from './chat.repository';
import type { RivalTurnInput } from './chat-rival.input';
import { ChatRival, type RivalOption, type RivalRow } from './chat-rival.policy';
import { ChatRivalRepository } from './chat-rival.repository';
import { AppRivalsView, ChatRivalsView, type RivalLine } from './chat-rival.view';

// 후보 견주기 (O4b, docs/허브.md 5t). 바뀐 파일은 여기 없다: 화면이 그 사본의 변경(api/hubs/:id/changes)을 읽는다
@Injectable()
export class ChatRivalQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly hubDevices: HubDevices,
    private readonly folders: HubFolders,
  ) {
    super(db);
  }

  async get(actor: Actor, { id, turn }: RivalTurnInput): Promise<ChatRivalsView> {
    actor.assertOwner();
    const view = await this.turnOf(actor.requireSpace(), id, turn);
    if (view === null) throw new NotFound('후보를 맡긴 회차가 아니에요');
    return view;
  }

  /**
   * Moida 앱의 화면이 본다 (MCP chat_rivals): 대화를 주면 그 마지막 회차의 후보와 앱이 돌린 테스트,
   * 주지 않으면 그 컴퓨터에서 맡길 수 있는 엔진과 남은 구독
   */
  async ofApp(actor: Actor, chatId: string | null): Promise<AppRivalsView> {
    ChatRival.assertApp(actor);
    const spaceId = actor.requireSpace();
    const hubId = await this.hubDevices.hubOf(actor);
    if (chatId === null) return new AppRivalsView(await this.engines(spaceId, hubId), null);
    const chat = await new ChatRepository(this.sql).load(spaceId, chatId);
    chat.assertSender(actor.id, hubId);
    const view = await this.turnOf(spaceId, chatId, chat.turns);
    if (view === null) return new AppRivalsView([], null);
    const checks = await Promise.all(
      view.lines.map(({ copy }) => (copy === null ? null : this.folders.checkOf(spaceId, copy))),
    );
    return new AppRivalsView([], { turn: chat.turns, view, checks });
  }

  private async engines(spaceId: string, hubId: string | null) {
    if (hubId === null) return [];
    const now = new Date();
    const live = await new RunnerRepository(this.sql).liveEngines(
      spaceId,
      TaskEngine.liveSince(now),
      hubId,
    );
    const usage = await new PlanUsageRepository(this.sql).list(spaceId);
    return Engines.list()
      .filter((e) => live.includes(e.name))
      .map((e) => ({
        engine: e.view(),
        left: usage.filter((u) => u.tool === e.name).map((u) => u.view(now)),
      }));
  }

  /** 후보를 맡긴 회차가 아니면 null */
  private async turnOf(spaceId: string, id: string, turn: number): Promise<ChatRivalsView | null> {
    const store = new ChatRivalRepository(this.sql);
    const row = await store.rivalTurn(spaceId, id, turn);
    const mark = ChatRival.of(row?.payload);
    if (!row || !mark) return null;
    const rows = await store.rivalRows(row.id);
    const now = new Date();
    const lines = mark.options.map((o, i) => ChatRivalQuery.line(o, rows[i] ?? null, now));
    return new ChatRivalsView(row, lines, mark.picked);
  }

  private static line(option: RivalOption, row: RivalRow | null, now: Date): RivalLine {
    const part = PartCopy.of(row?.payload);
    const text = ChatRival.textOf(row?.result);
    const end = row?.finished_at ?? now;
    return {
      taskId: row?.id ?? null,
      name: ChatRival.nameOf(option),
      ...option,
      status: row?.status ?? 'queued',
      text: text.slice(0, 4000),
      error: ChatRival.errorOf(row?.result),
      tests: ChatRival.testsOf(text),
      seconds: row?.started_at
        ? Math.max(0, Math.round((end.getTime() - row.started_at.getTime()) / 1000))
        : null,
      tokens: Number(row?.tokens ?? 0),
      copy: part?.id ?? null,
      branch: row === null ? null : ChatRival.branchOf(row),
      merge: part?.merge ?? null,
      note: part?.error ?? null,
    };
  }
}
