import { ChangeSignal, TableRepository } from '../../platform';
import { workspaces } from '../hub.schema';
import type { WorkspaceRow } from '../hub.tables';
import { Workspace } from './workspace';

// hub.workspaces ↔ Workspace
export class WorkspaceRepository extends TableRepository<WorkspaceRow, Workspace> {
  protected readonly table = workspaces;
  protected readonly noun = '사본';
  /** 변경 신호의 주제 (id = 허브). 스크립트 사건마다 오는 hub와 나눈다: 읽을 때마다 앱이 git을 돌린다 */
  private static readonly SIGNAL = 'hub.workspace';

  protected toEntity(row: WorkspaceRow): Workspace {
    return Workspace.restore(row);
  }

  async known(spaceId: string, id: string): Promise<boolean> {
    return (await this.findOne({ space_id: spaceId, id })) !== null;
  }

  /** 앱의 답을 기다리는 사본 (앱이 다시 붙으면 다시 보낸다) */
  async waiting(hubId: string): Promise<readonly Workspace[]> {
    const rows = await this.sql<WorkspaceRow[]>`
      SELECT * FROM hub.workspaces WHERE hub_id = ${hubId} AND (state IN ('making', 'removing') OR merge IN ('waiting', 'checking', 'closing'))
      ORDER BY id`;
    return rows.map((r) => Workspace.restore(r));
  }

  /** 웹의 컴퓨터 화면 · 작업 화면을 깨운다 */
  protected override async saveParts(workspace: Workspace): Promise<void> {
    await ChangeSignal.send(this.sql, [
      new ChangeSignal(workspace.spaceId, WorkspaceRepository.SIGNAL, workspace.hubId),
    ]);
  }
}
