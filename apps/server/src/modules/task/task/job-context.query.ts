import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, SecretBox } from '../../platform';
import type { Agent } from '../agent/agent';
import { ChatUpdateQuery } from '../chat/chat-update.query';
import { ExternalToolQuery } from '../external-tool/external-tool.query';
import { HookQuery } from '../hook/hook.query';
import { OutputQuery } from '../output/output.query';
import { ProfileNoteQuery } from '../profile/profile-note.query';
import { ProjectQuery } from '../project/project.query';
import { ProjectToolQuery } from '../project-tool/project-tool.query';
import type { SkillPackage } from '../skill/skill-package';
import { SkillUseQuery } from '../skill-use/skill-use.query';
import { WorkItemQuery } from '../work-item/work-item.query';
import type { JobView } from './job.view';
import type { Task } from './task';
import { TaskQuery } from './task.query';
import { TaskRoomQuery } from './task-room.query';
import type { TeamRoster } from './team-roster';

// 빌려 주는 일에 함께 싣는 것 (JobService.lease에서 나눔): 하위 작업의 결과물 · 진행, 대화의 소식, 나에 대한 기록 · 프로젝트 · 훅,
// 일감, 작업장의 작업, 고를 스킬, 커넥터. 좁힌 범위의 일(바깥 요청)이면 나에 대한 기록 · 프로젝트 · 훅 · 커넥터를 싣지 않는다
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
    private readonly workItems: WorkItemQuery,
    private readonly hooks: HookQuery,
    private readonly rooms: TaskRoomQuery,
    private readonly projectTools: ProjectToolQuery,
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
    tooling: { extra: string | null; localMcp: boolean },
  ): Promise<JobView> {
    const made = await this.outputs.madeBy(
      actor,
      children.map((c) => c.id),
    );
    // 끝나지 않은 하위 작업의 최근 진행 기록 (2026-11-20): 깨어난 팀장이 어디까지 됐는지 보고 나눠 맡긴다
    const open = children.filter((c) => c.open).map((c) => c.id);
    // 작업장의 작업 (W3a): 이 일이 가리키는 작업의 기억과 바뀐 것 (workshop이 등록한 읽기), 좁힌 범위인가.
    // 좁힌 범위(바깥 요청의 대화)면 토큰의 도구를 좁히고 나에 대한 기록 · 프로젝트 · 커넥터를 싣지 않는다 (작업장.md 6.1)
    const place = agent ? await this.rooms.forJob(actor, task.spaceId, task.id) : null;
    const narrow = place?.narrow === true;
    const view = task.jobView(agent, this.box, roster, children, skill?.jobView() ?? null, narrow);
    view.withOutputs(made).withProgress(await this.progress.progressOf(actor, open));
    view.withChat(await this.chats.forJob(actor, task.id));
    // 나에 대한 기록 (Moida 2 S4b): 모든 에이전트의 일 맨 앞에 (끝내지 않은 줄)
    // 훅 (docs/운영.md D28 · 13.5 P5): Moida 전체와 그 프로젝트의 훅 (저장소 파일의 훅은 러너가 직접 읽는다)
    if (agent && !narrow) {
      const here = await this.projects.hereOf(actor, task.id);
      view.withProfile(
        await this.profile.forJob(actor, task.spaceId),
        await this.projects.forJob(actor, task.id),
        await this.hooks.forJob(actor, task.spaceId, here?.id ?? null),
        // 프로젝트 도구 (2026-12-10 B): 그 프로젝트에서 에이전트가 남긴 도구. 칸 일에는 파일까지 (러너가 tools/<이름>/에 푼다)
        await this.projectTools.forJob(actor, task.spaceId, here?.id ?? null, task.id),
      );
      // 지금 자리 (2026-12-07): Moda의 일에만. 맡기기 전에 repo_* · screen_read로 직접 보게
      if (agent.lead) view.withHere(here);
    }
    // 일감 (P3): 이 일이 가리키는 열린 일감 (단계 · 완료 조건)
    if (agent) view.withWorkItem(await this.workItems.forJob(actor, task.id));
    view.withRoom(place?.room ?? null);
    // 역할마다 스킬을 키운다 (2026-11-28): 에이전트가 더 고를 스킬 (자기 역할 것을 점수순으로 먼저, 대표는 맡기기만 해서 뺀다)
    if (agent && !agent.lead)
      view.withSkillChoices(
        await this.skillUses.forJob(actor, task.spaceId, agent.preset, task.skill),
      );
    // 외부 도구 (2차 7단계): 이 에이전트에게 허락한 것만, 토큰은 여기서 풀려 이 일과 함께만 나간다.
    // 커넥터를 견주는 일(P7)이면 그 커넥터 하나를 더한다
    // 로컬(npm) 커넥터는 띄울 수 있다고 알린 러너(내 컴퓨터)에게만: 서버 러너 · 칸에는 패키지도 환경 변수도 가지 않는다
    // 좁힌 범위의 일에는 커넥터를 싣지 않는다 (담당 없이 부르면 빈 목록)
    const { extra, localMcp } = tooling;
    const owner = narrow ? null : agent;
    const tools = await this.tools.forJob(actor, owner, task.checkedToolId, extra, localMcp);
    return view.withPrompt(prompt?.jobView() ?? null).withTools(tools);
  }
}
