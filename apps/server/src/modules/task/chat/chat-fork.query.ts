import { Injectable } from '@nestjs/common';
import { BaseQuery, Database, HubDevices, HubRepos, PastSessions } from '../../platform';
import { TaskStates } from '../task/task-states.policy';
import type { ChatRow } from '../task.tables';

type ForkRow = Pick<ChatRow, 'owner_id' | 'taken_turn' | 'created_at'> & {
  id: string;
  session_id: string;
  /** 아직 CLI 세션을 남긴 실행이 없는가 (첫 실행) */
  first: boolean;
};

/** 이어받은 터미널의 세션: 그 도구의 AI와 도구가 붙인 번호 */
export interface ForkSource {
  readonly engine: string;
  readonly session: string;
  readonly first: boolean;
}

// 터미널의 세션을 그대로 이어서 하기 (docs/허브.md 5p-7). 자기 컴퓨터에서 직접 연 Claude Code · Codex 세션을 이어받은 대화의
// 첫 실행은 글로 옮긴 이야기 대신 그 세션 파일을 갈라 연다. 두 도구는 서로의 파일을
// 열지 못해 그 대화는 끝까지 그 도구의 AI가 한다. 서버는 세션의 번호만 주고, 파일은 그 컴퓨터의 앱이 찾는다.
// 못 열면 앱이 글로 옮긴 이야기(ChatTakenQuery)로 시작하므로 여기서 틀려도 대화는 이어진다
@Injectable()
export class ChatForkQuery extends BaseQuery {
  /** 갈라 열 수 있는 도구와 그 AI (엔진 목록의 이름) */
  private static readonly ENGINES: Readonly<Record<string, string>> = {
    claude_code: 'claude',
    codex: 'codex',
  };

  constructor(
    db: Database,
    private readonly past: PastSessions,
    private readonly devices: HubDevices,
    private readonly repos: HubRepos,
  ) {
    super(db);
  }

  static opens(tool: string): boolean {
    return ChatForkQuery.ENGINES[tool] !== undefined;
  }

  /** 그 일의 대화가 이어받은 세션. 이어받은 대화가 아니거나 자기 컴퓨터의 자기 세션이 아니면 null */
  async sourceOf(
    spaceId: string,
    taskId: string,
    hubId: string | null,
  ): Promise<ForkSource | null> {
    if (hubId === null) return null;
    const [row] = await this.openTurns(spaceId, hubId, taskId);
    return row ? ((await this.found(spaceId, hubId, [row])).get(row.id) ?? null) : null;
  }

  /**
   * 터미널에서 아직 답하는 중인 세션을 이어받아 기다릴 일들. 도중에 가르면 하던 도구의 결과를 잃는다.
   * engines: 그 컴퓨터가 갈라 열 수 있는 AI
   */
  async waiting(
    spaceId: string,
    hubId: string | null,
    engines: readonly string[],
  ): Promise<readonly string[]> {
    if (hubId === null) return [];
    const working = new Set(
      Object.entries(ChatForkQuery.ENGINES).flatMap(([tool, engine]) =>
        engines.includes(engine) ? this.devices.working(hubId, tool) : [],
      ),
    );
    if (working.size === 0) return [];
    const first = (await this.openTurns(spaceId, hubId, null)).filter((row) => row.first);
    const found = await this.found(spaceId, hubId, first);
    return [...found].flatMap(([taskId, { session }]) => (working.has(session) ? [taskId] : []));
  }

  /** 세션을 이어받은 대화의 끝나지 않은 회차 */
  private openTurns(spaceId: string, hubId: string, taskId: string | null): Promise<ForkRow[]> {
    return this.sql<ForkRow[]>`
      SELECT t.id, c.taken_session_id AS session_id, c.owner_id, c.taken_turn, c.created_at,
             NOT EXISTS (
               SELECT 1 FROM task.task_runs r
                WHERE r.space_id = c.space_id AND r.cli_session IS NOT NULL
                  AND r.lineage = 'chat:' || c.id || ':' || c.agent_id) AS first
        FROM task.tasks t
        JOIN task.chats c ON c.space_id = t.space_id AND c.id::text = t.payload->'chat'->>'chatId'
       WHERE t.space_id = ${spaceId} AND t.runs_on = ${hubId}
         AND t.status = ANY(${[...TaskStates.OPEN]}::text[])
         AND c.taken_session_id IS NOT NULL AND c.taken_turn IS NOT NULL AND c.work_dir IS NOT NULL
         ${taskId === null ? this.sql`` : this.sql`AND t.id = ${taskId}`}`;
  }

  /** 일마다 그 세션: 내 것이고, 이 컴퓨터의 앱이 올렸고, 마지막 회차까지 이어받은 것만 */
  private async found(
    spaceId: string,
    hubId: string,
    rows: readonly ForkRow[],
  ): Promise<ReadonlyMap<string, ForkSource>> {
    const found = new Map<string, ForkSource>();
    for (const row of rows) {
      const origin = await this.past.open.originOf(spaceId, row.session_id);
      const engine = ChatForkQuery.ENGINES[origin?.tool ?? ''];
      if (!origin?.sourceId || engine === undefined) continue;
      if (origin.ownerId !== row.owner_id || origin.deviceId === null) continue;
      if ((await this.repos.open.ofDevice(spaceId, origin.deviceId)) !== hubId) continue;
      if (await this.cutShort(row)) continue;
      found.set(row.id, { engine, session: origin.sourceId, first: row.first });
    }
    return found;
  }

  /**
   * 사람이 앞 회차를 골라 이어받았는가: 대화를 열 때 그 뒤 회차가 보였다. 가르면 고르지 않은 뒤 회차까지 들어온다.
   * 회차를 시작한 때로 보지 않는다: Codex의 회차는 답이 끝나야 들어와, 답하는 중에 연 대화는 그것을 보지 못했다
   */
  private async cutShort(row: ForkRow): Promise<boolean> {
    const next = (row.taken_turn ?? 0) + 1;
    const [after] = await this.past.open.turns(row.session_id, next, 1, 1);
    return after?.n === next && after.heardAt < row.created_at;
  }
}
