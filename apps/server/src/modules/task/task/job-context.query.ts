import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, SecretBox } from '../../platform';
import type { Agent } from '../agent/agent';
import { ChatTakenQuery } from '../chat/chat-taken.query';
import { ChatUpdateQuery } from '../chat/chat-update.query';
import { ExternalToolQuery } from '../external-tool/external-tool.query';
import { HookQuery } from '../hook/hook.query';
import { OutputQuery } from '../output/output.query';
import { ProfileNoteQuery } from '../profile/profile-note.query';
import { ProjectQuery } from '../project/project.query';
import type { SkillPackage } from '../skill/skill-package';
import { SkillUseQuery } from '../skill-use/skill-use.query';
import type { JobView } from './job.view';
import type { Task } from './task';
import { TaskQuery } from './task.query';
import type { TeamRoster } from './team-roster';

// 빌려 주는 일에 함께 싣는 것 (JobService.lease에서 나눔): 하위 작업의 결과물 · 진행, 대화의 소식, 나에 대한 기록 · 프로젝트 · 훅,
// 고를 스킬, 커넥터. 좁힌 범위의 일(바깥 요청)이면 나에 대한 기록 · 프로젝트 · 훅 · 커넥터를 싣지 않는다
@Injectable()
export class JobContextQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly box: SecretBox,
    private readonly outputs: OutputQuery,
    private readonly chats: ChatUpdateQuery,
    private readonly tools: ExternalToolQuery,
    private readonly progress: TaskQuery,
    private readonly skillUses: SkillUseQuery,
    private readonly profile: ProfileNoteQuery,
    private readonly projects: ProjectQuery,
    private readonly hooks: HookQuery,
    private readonly taken: ChatTakenQuery,
  ) {
    super(db);
  }

  /**
   * 빌려 준 일 하나. 목표 사슬, 바로 아래 팀(팀원 정보), 깨어난 일이면 하위 작업의 결과와 그 결과물, 스킬의 지금 판을 함께 싣는다
   */
  async jobOf(
    actor: Actor,
    task: Task,
    children: readonly Task[],
    agent: Agent | null,
    roster: TeamRoster,
    skill: SkillPackage | null,
    prompt: SkillPackage | null,
    tooling: { extra: string | null; localMcp: boolean; relay: boolean },
  ): Promise<JobView> {
    const made = await this.outputs.madeBy(
      actor,
      children.map((c) => c.id),
    );
    // 끝나지 않은 하위 작업의 최근 진행 기록 (2026-11-20): 깨어난 팀장이 어디까지 됐는지 보고 나눠 맡긴다
    const open = children.filter((c) => c.open).map((c) => c.id);
    const view = task.jobView(agent, this.box, roster, children, skill?.jobView() ?? null);
    view.withOutputs(made).withProgress(await this.progress.progressOf(actor, open));
    view.withChat(await this.chats.forJob(actor, task.id));
    // 이어받은 앞 이야기 (O5c): 옮겨 적지 않고 빌려줄 때 원본에서 그 회차까지만 붙인다
    view.withPayload(await this.taken.payloadOf(actor, view.source));
    // 나에 대한 기록 (Moida 2 S4b): 모든 에이전트의 일 맨 앞에 (끝내지 않은 줄)
    // 훅 (docs/운영.md D28 · 13.5 P5): Moida 전체와 그 프로젝트의 훅 (저장소 파일의 훅은 러너가 직접 읽는다)
    // 팀원의 일(O5a)에는 나에 대한 기록 · 프로젝트 · 커넥터를 싣지 않는다 (관리자의 것). 훅은 지킨다
    const mine = actor.ownerId === null;
    if (agent && !mine)
      view.withProfile([], null, await this.hooks.forJob(actor, task.spaceId, null));
    if (agent && mine) {
      const here = await this.projects.hereOf(actor, task.id);
      view.withProfile(
        await this.profile.forJob(actor, task.spaceId),
        await this.projects.forJob(actor, task.id),
        await this.hooks.forJob(actor, task.spaceId, here?.id ?? null),
      );
      // 지금 자리 (2026-12-07): Moda의 일에만. 맡기기 전에 repo_* · screen_read로 직접 보게
      if (agent.lead) view.withHere(here);
    }
    // 일 종류마다 스킬을 키운다 (2026-11-28, 2026-12-14 역할 대신 종류): 더 고를 스킬 (그 종류의 것을 점수순으로 먼저)
    if (agent)
      view.withSkillChoices(
        await this.skillUses.forJob(actor, task.spaceId, task.kind, task.skill),
      );
    // 외부 도구 (2차 7단계): 이 에이전트에게 허락한 것만, 토큰은 여기서 풀려 이 일과 함께만 나간다.
    // 로컬(npm) 커넥터는 띄울 수 있다고 알린 러너(내 컴퓨터)에게만: 서버 러너 · 칸에는 패키지도 환경 변수도 가지 않는다
    // 도구를 좁힌 일(코드 칸 · 남이 쓴 글이 시작한 회차)에는 MCP가 없다 (토큰도 내려보내지 않는다)
    if (!mine || (agent && task.actorFor(agent).narrowed))
      return view.withPrompt(prompt?.jobView() ?? null).withTools([]);
    const { extra, localMcp } = tooling;
    // 사람 컴퓨터의 앱(M2)에서 도는 일은 원격 MCP의 토큰을 받지 않는다: 서버가 이어 준다
    const relay = tooling.relay ? view.token : null;
    const tools = await this.tools.forJob(actor, agent, task.checkedToolId, extra, localMcp, relay);
    return view.withPrompt(prompt?.jobView() ?? null).withTools(tools);
  }
}
