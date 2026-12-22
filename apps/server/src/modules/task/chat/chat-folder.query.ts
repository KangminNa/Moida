import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, HubFolders, RuleViolation } from '../../platform';
import { ChatFolderListView, ChatFolderView } from './chat-folder.view';
import { type ChatCopy, ChatPlace, type CopyWish } from './chat-place.policy';

// 작업 폴더 (L1 2026-12-20, docs/허브.md 5k장): 대화가 고른 컴퓨터의 폴더 하나.
// 권한은 hub의 표라 platform HubFolders로 묻는다 (사람이 그 컴퓨터에 준 파일 쓰기 권한이 덮어야 고를 수 있다)
@Injectable()
export class ChatFolderQuery extends BaseQuery {
  /** 폴더 목록에 싣는 최근 폴더 수 */
  private static readonly RECENT = 20;

  constructor(
    db: Database,
    private readonly folders: HubFolders,
  ) {
    super(db);
  }

  /**
   * 대화에 둘 폴더를 다듬고 확인한다. null이면 폴더 없음.
   * 서버를 고른 대화면 work_dir_needs_hub, 그 컴퓨터의 파일 쓰기 권한이 덮지 않으면 work_dir_not_granted (422)
   */
  async checked(actor: Actor, hubId: string | null, raw: string | null): Promise<string | null> {
    actor.assertOwner();
    if (raw === null || raw.trim() === '') return null;
    if (hubId === null)
      throw new RuleViolation('작업 폴더는 컴퓨터를 고른 대화에서만 써요').because(
        'work_dir_needs_hub',
      );
    const path = HubFolders.normalize(raw);
    const granted = await this.folders.granted(actor, hubId);
    if (HubFolders.modeOf(granted, path) !== 'write')
      throw new RuleViolation('그 폴더에 파일 쓰기 권한이 없어요').because('work_dir_not_granted');
    return path;
  }

  /** 새 대화의 폴더와, 청했으면 사본 (O2, docs/허브.md 5n). 사본의 수가 다 찼으면 422 workspace_limit */
  async placeFor(
    actor: Actor,
    hubId: string | null,
    raw: string | null,
    wish: CopyWish | null,
    now: Date,
  ): Promise<{ workDir: string | null; copy: ChatCopy | null }> {
    const workDir = await this.checked(actor, hubId, raw);
    if (wish === null) return { workDir, copy: null };
    if (workDir === null || hubId === null)
      throw new RuleViolation('사본은 작업 폴더를 고른 대화에서만 써요').because('copy_needs_dir');
    await this.folders.assertCopyRoom(actor, hubId);
    return { workDir, copy: ChatPlace.copy(wish, now) };
  }

  /** GET /api/hubs/:id/folders: 그 컴퓨터에서 고를 수 있는 폴더 (받은 파일 권한 + 최근에 쓴 작업 폴더) */
  async list(actor: Actor, hubId: string): Promise<ChatFolderListView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const granted = await this.folders.granted(actor, hubId);
    const recent = await this.sql<{ work_dir: string; at: Date }[]>`
      SELECT work_dir, max(updated_at) AS at FROM task.chats
       WHERE space_id = ${spaceId} AND target_hub_id = ${hubId} AND work_dir IS NOT NULL
         AND deleted_at IS NULL
       GROUP BY work_dir ORDER BY at DESC LIMIT ${ChatFolderQuery.RECENT}`;
    const seen = new Set<string>();
    const lines: ChatFolderView[] = [];
    for (const r of recent) {
      const mode = HubFolders.modeOf(granted, r.work_dir);
      if (mode === null) continue; // 권한을 거둔 폴더는 고를 수 없다
      seen.add(r.work_dir);
      lines.push(new ChatFolderView(r.work_dir, mode, r.at));
    }
    for (const g of granted)
      if (g.path !== '' && !seen.has(g.path)) {
        seen.add(g.path);
        lines.push(new ChatFolderView(g.path, g.mode, null));
      }
    return new ChatFolderListView(
      lines,
      granted.some((g) => g.path === '' && g.mode === 'write'),
    );
  }
}
