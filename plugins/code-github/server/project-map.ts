import { type Actor, Command, Operation, type Work } from '../../../apps/server/src/plugin-api';
import { codeTaskRequested } from './code-task';
import { repos } from './schema';
import { ConfirmedView } from './views';

type MapInput = {
  spaceId: string;
  repoId: string;
  requestId: string;
  agentId: string;
  name: string;
};

/** 지도 만들기 일이 고치는 곳: 저장소 맨 위의 규칙 문서 하나 */
const MAP_PATHS = ['AGENTS.md'] as const;

/**
 * 프로젝트 지도 만들기 (docs/운영.md 13.2 P2): 관리자가 프로젝트 화면에서 맡기면 코어가 task.project.map_requested를 남기고,
 * 여기서 그 프로젝트의 저장소로 설계 에이전트의 코드 작업을 연다 (고칠 곳은 AGENTS.md 하나, payload.code.map).
 * 올리기 · PR · 머지 승인은 다른 코드 작업과 같다. 저장소가 없거나 보관했으면 아무것도 열지 않는다. 같은 요청은 작업 하나
 */
export class MapRequested extends Command<MapInput> {
  readonly name = 'mapRequested';
  readonly allow = Operation.SYSTEM;

  input(raw: unknown): MapInput {
    return this.fields(raw, (f) => ({
      spaceId: f.uuid('spaceId'),
      repoId: f.uuid('repoId'),
      requestId: f.uuid('requestId'),
      agentId: f.uuid('agentId'),
      name: f.text('name', 60),
    }));
  }

  async run(work: Work, _actor: Actor, input: MapInput): Promise<ConfirmedView> {
    const repo = await work.row(repos, { id: input.repoId, space_id: input.spaceId });
    if (!repo || repo.archived_at) return new ConfirmedView(false);
    work.record(
      codeTaskRequested(
        input.spaceId,
        repo,
        `code-github:project-map:${input.requestId}`,
        `프로젝트 지도 만들기 (${input.name})`,
        MAP_PATHS,
        input.agentId,
        { map: true },
      ),
    );
    return new ConfirmedView(true);
  }
}
