import { Injectable } from '@nestjs/common';
import {
  Actor,
  type AgentActor,
  BaseQuery,
  Database,
  HostGate,
  NotFound,
  SecretBox,
  SettingActor,
  type SettingChangeInput,
  SystemActor,
} from '../../platform';
import type { Agent } from '../agent/agent';
import type { JobToolView } from '../task/job-tool.view';
import { externalTools } from '../task.schema';
import type { ExternalToolRow, TaskRow } from '../task.tables';
import { ConnectorPresets } from './connector-preset.policy';
import { ExternalTool } from './external-tool';
import {
  ConnectorPresetListView,
  ConnectorPresetView,
  ConnectorSettingsView,
  ConnectorSettingView,
  ExternalToolListView,
} from './external-tool.view';
import { ExternalToolOAuthService } from './external-tool-oauth.service';
import { GithubCredential } from './github-credential.policy';

// 외부 도구 읽기 (2차 7단계). 관리 화면의 목록과, 일을 빌려 줄 때 그 에이전트에게 붙일 도구.
// 토큰을 푸는 곳은 forJob(러너에게 가는 일)과 githubToken(기능 패키지가 빌리는 GitHub 자격, M1) 둘이다.
@Injectable()
export class ExternalToolQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly box: SecretBox,
    private readonly gate: HostGate,
  ) {
    super(db);
  }

  /** 추천 커넥터 (C2, 주인만): 저장소의 목록과 이미 더했는지 (같은 이름이나 같은 주소의 커넥터가 있음) */
  async presets(actor: Actor): Promise<ConnectorPresetListView> {
    actor.assertOwner();
    const rows = await this.rows(externalTools, { space_id: actor.requireSpace() });
    return new ConnectorPresetListView(
      ConnectorPresets.ALL.map(
        (p) =>
          new ConnectorPresetView(
            p,
            rows.some((r) => r.name === p.name || r.url === p.url),
          ),
      ),
    );
  }

  /** 콘솔의 외부 도구 메뉴 (주인만). 이름순, 도구마다 허락한 에이전트 */
  /** 붙이기 승인의 대상 버전 (Moida 2 S1, 능력 task.tool.plug): 요청자 공간의 제안된 도구. 없으면 404 */
  async proposedVersion(actor: Actor, toolId: string): Promise<number> {
    actor.assertCan(Actor.AGENT);
    const [row] = await this.sql<{ version: number }[]>`
      SELECT version FROM task.external_tools
      WHERE id = ${toolId} AND space_id = ${actor.requireSpace()} AND status = 'proposed'`;
    if (!row) throw new NotFound('제안된 외부 도구가 없어요 (propose_tool의 tool_id)');
    return row.version;
  }

  async list(actor: Actor): Promise<ExternalToolListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const rows = await this.rows(externalTools, { space_id: spaceId }, { order: ['name'] });
    const agents = await this.sql<{ id: string; name: string; external_tools: string[] }[]>`
      SELECT id, name, external_tools FROM task.agents
      WHERE space_id = ${spaceId} AND deleted_at IS NULL AND cardinality(external_tools) > 0
      ORDER BY id`;
    const origin = await this.gate.siteOrigin();
    return new ExternalToolListView(
      rows.map((r) =>
        ExternalTool.restore(r).view(agents.filter((a) => a.external_tools.includes(r.name))),
      ),
      origin ? `${origin}${ExternalToolOAuthService.CALLBACK_PATH}` : null,
    );
  }

  /** get_settings { kind: connectors } (C4): 대표 · 설정 제안 허락을 받은 에이전트가 읽는다 */
  async settings(actor: Actor): Promise<ConnectorSettingsView> {
    const spaceId = SettingActor.spaceOf(actor);
    const rows = await this.rows(externalTools, { space_id: spaceId }, { order: ['name'] });
    const agents = await this.grantedAgents(spaceId);
    return new ConnectorSettingsView(
      rows
        .filter((r) => r.status !== 'proposed')
        .map((r) => new ConnectorSettingView(r, agents(r.name))),
    );
  }

  /** 제안의 지금 값 */
  async settingNow(actor: Actor, change: SettingChangeInput): Promise<ConnectorSettingView> {
    const spaceId = SettingActor.spaceOf(actor);
    const row =
      change.targetId === null
        ? null
        : await this.row(externalTools, { space_id: spaceId, id: change.targetId });
    if (!row || row.status === 'proposed') throw new NotFound('MCP를 찾을 수 없어요');
    return new ConnectorSettingView(row, (await this.grantedAgents(spaceId))(row.name));
  }

  /** 커넥터 이름 → 허락한 에이전트 이름 (지우지 않은 것) */
  private async grantedAgents(spaceId: string): Promise<(name: string) => string[]> {
    const agents = await this.sql<{ name: string; external_tools: string[] }[]>`
      SELECT name, external_tools FROM task.agents
      WHERE space_id = ${spaceId} AND deleted_at IS NULL AND cardinality(external_tools) > 0
      ORDER BY name`;
    return (tool) => agents.filter((a) => a.external_tools.includes(tool)).map((a) => a.name);
  }

  /**
   * GitHub 자격 (M1, platform `Credentials`의 github): 그 공간의 켜진 GitHub MCP 항목(주소가 GitHub 원격 MCP)의 토큰.
   * 서버 자신만 (기능 패키지가 쓸 때마다 묻는다). 바뀐 도구 목록을 기다리는 항목도 토큰은 준다: 승인은 AI의 도구를 막는 일이라서
   */
  async githubToken(actor: Actor, spaceId: string): Promise<string | null> {
    actor.assertOwnerOrSystem();
    const [row] = await this.sql<ExternalToolRow[]>`
      SELECT * FROM task.external_tools
      WHERE space_id = ${spaceId} AND status = ${ExternalTool.ACTIVE} AND transport = 'http'
        AND starts_with(url, ${GithubCredential.URL_PREFIX})
        AND (secret IS NOT NULL OR token IS NOT NULL)
      ORDER BY id LIMIT 1`;
    return row ? GithubCredential.tokenOf(row, this.box) : null;
  }

  /**
   * 서버 러너의 나가는 프록시에 더할 호스트 (2026-12-12 MCP 자동 허용): 모든 공간의 켜진 원격 MCP 주소의 호스트.
   * 서버 자신만 (EgressHostsJob). 제안 · 꺼짐은 빼고, 로컬(stdio)은 주소가 없다
   */
  async egressHosts(actor: Actor): Promise<string[]> {
    SystemActor.require(actor);
    const rows = await this.sql<Pick<ExternalToolRow, 'url'>[]>`
      SELECT DISTINCT url FROM task.external_tools
      WHERE status = ${ExternalTool.ACTIVE} AND transport = 'http' AND url <> ''`;
    const hosts = new Set<string>();
    for (const { url } of rows) {
      const host = URL.canParse(url) ? new URL(url).hostname.toLowerCase() : '';
      if (host !== '') hosts.add(host);
    }
    return [...hosts].sort();
  }

  /**
   * 일을 빌려 줄 때 그 에이전트에게 붙일 도구 (next_jobs의 tools). 러너만 부른다.
   * 객체설계 4장의 예외: 토큰을 푸는 읽기라 엔티티(`ExternalTool.jobView`)를 거친다 (`AiLoginQuery.token`과 같다)
   * relay: 사람 컴퓨터의 앱에서 도는 일이면 그 일의 작업 토큰 (원격 MCP의 토큰 대신 싣는다)
   * 허락한 이름 중 켜져 있고 토큰이 갖춰진 것만 (OAuth면 로그인했고 접근 토큰이 끝나지 않은 것, C1)
   */
  async forJob(
    actor: Actor,
    agent: Agent | null,
    checkedToolId: string | null,
    extra: string | null = null,
    localMcp = false,
    relay: string | null = null,
  ): Promise<readonly JobToolView[]> {
    actor.assertCan(Actor.RUN);
    // 커넥터 확인 (tool_check, 2026-11-15 MCP 1단계): 에이전트가 없고 확인할 도구 하나만 (러너가 tools/list를 부른다)
    if (checkedToolId !== null) return this.checked(actor.requireSpace(), checkedToolId, localMcp);
    // 설정 견주기(P7)로 커넥터를 견주는 일이면 그 이름 하나를 더한다 (허락은 반영할 때 관리자가)
    // Moda는 켠 MCP를 모두 쓴다 (2026-12-14 Moda 하나: 에이전트마다의 허락이 없다). 바깥 에이전트 · 옛 에이전트는 허락한 것만
    const names =
      extra === null ? [...(agent?.externalTools ?? [])] : [...(agent?.externalTools ?? []), extra];
    // 코드 러너 칸에는 싣지 않는다: 칸의 AI에게 알려 주지 않는 도구이고(Job.withTools), 칸은 허용 목록의 호스트로만 나간다.
    // 셸이 있는 칸에 쓰지 않는 토큰을 내려보내지 않는다 (2026-12-25)
    if (!agent || actor.inSandbox()) return [];
    const rows = await this.allowed(agent.spaceId, agent.lead ? null : names);
    // 로컬(npm) 커넥터는 띄울 수 있다고 알린 러너에게만
    const tools = rows.map((r) => ExternalTool.restore(r)).filter((t) => localMcp || !t.local);
    if (relay === null) return tools.map((t) => t.jobView(this.box));
    // 사람 컴퓨터의 앱: 원격 MCP는 토큰 없이 서버가 이어 준다. 사이트 주소를 모르면 붙이지 않는다
    const origin = await this.gate.siteOrigin();
    return tools
      .filter((t) => t.local || origin !== null)
      .map((t) =>
        t.local ? t.jobView(this.box) : t.jobView(this.box).relayed(origin ?? '', relay),
      );
  }

  /** 이어 줄 원격 MCP 한 줄 (ConnectorRelayService): 도는 일의 에이전트에게 지금 허락한 것만. 팀원의 일은 쓰지 못한다 (O5a) */
  async relayed(actor: AgentActor, name: string): Promise<Readonly<ExternalToolRow>> {
    const none = new NotFound('그런 MCP가 없어요');
    if (actor.ownerId !== null) throw none;
    const [agent] = await this.sql<{ lead: boolean; external_tools: string[] }[]>`
      SELECT lead, external_tools FROM task.agents
      WHERE id = ${actor.id} AND space_id = ${actor.requireSpace()} AND deleted_at IS NULL`;
    if (!agent || (!agent.lead && !agent.external_tools.includes(name))) throw none;
    const [tool] = await this.allowed(actor.requireSpace(), [name]);
    if (!tool || tool.transport !== 'http') throw none;
    return tool;
  }

  /** 지금 일에 붙일 수 있는 MCP. names가 null이면 모두 */
  private async allowed(
    spaceId: string,
    names: readonly string[] | null,
  ): Promise<readonly ExternalToolRow[]> {
    if (names?.length === 0) return [];
    const rows = await this.rows(externalTools, {
      space_id: spaceId,
      ...(names === null ? {} : { name: [...names] }),
      status: ExternalTool.ACTIVE,
    });
    const now = new Date();
    return rows.filter((r) => ExternalTool.restore(r).usable(now));
  }

  /**
   * 끝난 작업 하나 (ExternalToolService.noteTask). 커넥터 확인의 결과 · 에이전트의 일의 커넥터 사용을 적으려고 읽는다.
   * 에이전트가 허락받은 도구 이름을 함께 (그 이름만 적는다)
   */
  async finished(actor: Actor, spaceId: string, taskId: string): Promise<FinishedTask | null> {
    actor.assertOwnerOrSystem();
    const [row] = await this.sql<FinishedTask[]>`
      SELECT t.kind, t.status, t.payload, t.result, t.finished_at,
        CASE WHEN a.lead THEN coalesce((SELECT array_agg(x.name) FROM task.external_tools x
          WHERE x.space_id = t.space_id), '{}')
          ELSE coalesce(a.external_tools, '{}') END AS external_tools
      FROM task.tasks t LEFT JOIN task.agents a ON a.id = t.agent_id
      WHERE t.space_id = ${spaceId} AND t.id = ${taskId}`;
    return row ?? null;
  }

  private async checked(
    spaceId: string,
    toolId: string,
    localMcp: boolean,
  ): Promise<readonly JobToolView[]> {
    const rows = await this.rows(externalTools, { space_id: spaceId, id: toolId });
    const now = new Date();
    return rows
      .map((r) => ExternalTool.restore(r))
      .filter((t) => t.ready(now) && (localMcp || !t.local))
      .map((t) => t.jobView(this.box));
  }
}

/** 끝난 작업에서 읽는 칸 (표 행에 에이전트의 허락 목록을 더한 모양) */
export type FinishedTask = Pick<
  TaskRow,
  'kind' | 'status' | 'payload' | 'result' | 'finished_at'
> & {
  external_tools: string[];
};
