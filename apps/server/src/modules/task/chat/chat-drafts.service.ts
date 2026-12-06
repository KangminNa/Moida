import { Injectable } from '@nestjs/common';
import { Actor, AgentActor, BaseService, Conflict, Database, Forbidden } from '../../platform';
import { AgentRepository } from '../agent/agent.repository';
import { DraftOutputQuery } from '../output/draft-output.query';
import { TaskRepository } from '../task/task.repository';
import { TaskRoomQuery } from '../task/task-room.query';
import { WorkItemQuery } from '../work-item/work-item.query';
import { ChatRepository } from './chat.repository';
import type { OfferDraftsInput } from './chat-drafts.input';
import { DraftsOfferedView } from './chat-update.view';
import { TurnDrafts, type TurnDraftsRow } from './turn-drafts.policy';

// 시안 고르기 쓰기 (docs/운영.md 13.4, P4). 대표가 MCP offer_drafts로 디자이너 에이전트의 시안 2~3벌을 회차 작업의
// payload.chat.drafts에 적고 소식(question)을 남긴다. 화면이 회차의 drafts로 카드를 그리고, 관리자가 고르면
// (일감이 있으면 POST api/work-items/:id/design) 고른 시안이 다음 회차의 메시지가 된다. 잠그는 순서는 작업 → (대화는 쓰기만)
@Injectable()
export class ChatDraftsService extends BaseService {
  constructor(
    db: Database,
    private readonly outputs: DraftOutputQuery,
    private readonly workItems: WorkItemQuery,
    private readonly rooms: TaskRoomQuery,
  ) {
    super(db);
  }

  async offer(actor: Actor, req: OfferDraftsInput): Promise<DraftsOfferedView> {
    actor.assertCan(Actor.AGENT);
    if (!(actor instanceof AgentActor) || !actor.spaceId || !actor.id)
      throw new Forbidden(Actor.AGENT);
    const { spaceId, id: agentId, taskId } = actor;
    // 결과물(HTML)과 작업의 그림 버전(Penpot 시안, G3)을 따로 읽고 보낸 순서대로 맞춘다
    const outputIds = req.drafts.flatMap((d) => (d.outputId === null ? [] : [d.outputId]));
    const versionIds = req.drafts.flatMap((d) =>
      d.roomVersionId === null ? [] : [d.roomVersionId],
    );
    const outputs = new Map(
      (await this.outputs.drafts(actor, spaceId, outputIds)).map((o) => [o.id, o]),
    );
    const byVersion = new Map(
      (await this.rooms.draftVersions(actor, versionIds)).map((v) => [v.versionId, v]),
    );
    if (req.workItemId !== null) await this.workItems.assertOpen(actor, [req.workItemId]);
    const row: TurnDraftsRow = {
      summary: req.summary,
      workItemId: req.workItemId,
      drafts: req.drafts.map((d) => {
        const o = d.outputId === null ? null : outputs.get(d.outputId);
        const v = d.roomVersionId === null ? null : byVersion.get(d.roomVersionId);
        return {
          outputId: o?.id ?? null,
          roomVersionId: v?.versionId ?? null,
          itemId: v?.itemId ?? null,
          roomId: v?.roomId ?? null,
          name: o?.name ?? v?.title ?? '',
          title: d.title,
          note: d.note,
          desktop: o?.desktop ?? null,
          phone: o?.phone ?? null,
        };
      }),
    };
    const now = new Date();
    return this.transaction(async (tx) => {
      const tasks = new TaskRepository(tx);
      const task = await tasks.lockById(taskId);
      const lead = await new AgentRepository(tx).findLead(spaceId);
      if (task?.spaceId !== spaceId || task.agentId !== agentId || lead?.id !== agentId)
        throw new Forbidden(Actor.AGENT, '대화 회차를 맡은 대표만 시안을 내요');
      if (!task.open) throw new Conflict('끝난 회차예요');
      const chats = new ChatRepository(tx);
      const place = await chats.placeOf(taskId);
      if (!place) throw new Forbidden(Actor.AGENT, '대화 회차를 맡은 대표만 시안을 내요');
      task.declare((p) => TurnDrafts.declare(p, row));
      await tasks.save(task);
      const chat = await chats.load(spaceId, place.chat_id);
      chat.note('question', TurnDrafts.news(row), taskId, agentId, now);
      await chats.save(chat);
      // Penpot 시안은 그 버전이 그림이라 찍을 것이 없다
      const unshot = row.drafts.filter(
        (d) => d.outputId !== null && (d.desktop === null || d.phone === null),
      ).length;
      return new DraftsOfferedView(row.drafts.length, unshot);
    });
  }
}
