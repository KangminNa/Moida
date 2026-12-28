import type { HubRow } from '../hub.tables';

// 사람이 직접 연 세션 (docs/허브.md 5p-4). 표 행이 아니라 앱이 마지막으로 알린 direct.state다

export interface DirectSession {
  readonly tool: string;
  /** 그 도구가 붙인 세션 번호 */
  readonly session: string;
  /** 폴더의 이름만 */
  readonly folder: string;
  readonly state: 'work' | 'wait' | 'done' | 'fail' | 'halt' | 'quiet';
  /** 이 상태가 된 때 (그 컴퓨터의 시계) */
  readonly at: Date;
}

export type DirectHubRow = Pick<HubRow, 'id' | 'name' | 'owner_id'>;

/** api/direct-sessions: 연결된 컴퓨터마다 직접 연 세션들 */
export class HubDirectView {
  constructor(
    private readonly hubs: readonly DirectHubRow[],
    private readonly itemsOf: (hubId: string) => readonly DirectSession[],
  ) {}

  toJSON() {
    return {
      sessions: this.hubs.flatMap((hub) =>
        this.itemsOf(hub.id).map((s) => ({
          hubId: hub.id,
          hub: hub.name,
          ownerId: hub.owner_id,
          tool: s.tool,
          session: s.session,
          folder: s.folder,
          state: s.state,
          at: s.at.toISOString(),
        })),
      ),
    };
  }
}
