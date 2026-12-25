import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { SkillQuery } from '../skill/skill.query';
import { CreateTaskInput } from '../task/task.input';
import { TaskService } from '../task/task.service';
import { ProfileNoteQuery } from './profile-note.query';
import { ProfileTidy } from './profile-tidy.policy';

// 기록 정리 (Moida 2 S4b, ProfileTidy): 대화의 회차가 끝날 때마다 정리할 때가 됐는지 보고, 되면 기록 에이전트에게
// 일 하나(지시문 틀 profile-tidy)를 맡긴다. 두 번 불려도 공간 · 날마다 하나다
@Injectable()
export class ProfileTidyHandler extends BaseHandler {
  static readonly TOPICS: readonly string[] = ['task.task.changed'];

  constructor(
    private readonly profile: ProfileNoteQuery,
    private readonly skills: SkillQuery,
    private readonly tasks: TaskService,
  ) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    if (event.data.status !== 'done') return;
    const actor = new SystemActor();
    const spaceId = event.spaceId;
    const agentId = await this.profile.memoryAgentOf(actor, spaceId);
    if (agentId === null) return;
    const last = await this.profile.lastTidy(actor, spaceId);
    const messages = await this.profile.ownerMessages(actor, spaceId, last?.created_at ?? null);
    if (!ProfileTidy.due(last, messages.length)) return;
    const instruction = (await this.skills.prompts(actor, spaceId)).fill(
      'profile-tidy',
      ProfileTidy.fields(messages, await this.profile.liveNotes(actor, spaceId)),
    );
    await this.tasks.request(
      actor,
      spaceId,
      CreateTaskInput.from({
        requestId: ProfileTidy.requestId(spaceId, new Date()),
        agentId,
        title: ProfileTidy.TITLE,
        instruction: instruction.slice(0, ProfileTidy.INSTRUCTION_MAX),
        priority: ProfileTidy.PRIORITY,
      }),
    );
  }
}
