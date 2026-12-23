import {
  Conflict,
  DomainEvent,
  type HubFolder,
  HubFolders,
  RuleViolation,
  TableEntity,
} from '../../platform';
import type { WorkspaceNew, WorkspaceRow } from '../hub.tables';

/** 대화가 청한 사본 (이벤트 task.workspace.asked의 칸) */
export interface WorkspaceAsk {
  readonly id: string;
  readonly chatId: string;
  readonly hubId: string;
  readonly source: string;
  readonly from: string | null;
  readonly branch: string;
  /** 원격의 from 브랜치를 받아 거기서 시작한다 (O5c). repo는 견줄 저장소의 주소, 모르면 null */
  readonly fetch: boolean;
  readonly repo: string | null;
  /** 나눈 일의 사본이면 그 일과 세션의 사본 (O4a). 세션의 사본이면 둘 다 null */
  readonly taskId: string | null;
  readonly parentId: string | null;
}

/** 앱이 답한 합치기의 결과 (O4a) */
export interface GatherReport {
  readonly state: 'merged' | 'conflict' | 'none' | 'left' | 'failed' | 'passed';
  readonly files: readonly string[];
}

/** 앱이 답한 만들기 · 지우기 · 합치기의 결과 */
export interface WorkspaceReport {
  readonly state: 'ready' | 'failed' | 'removed';
  readonly path: string | null;
  readonly base: string | null;
  readonly error: string | null;
  /** 합치기(workspace.gather)의 답이면 그 결과 */
  readonly merge: GatherReport | null;
}

// 작업 공간 하나 (hub.workspaces, O2 2026-12-22, docs/허브.md 5n): 세션 하나가 쓰는 저장소 사본(git worktree)과 브랜치.
// 실제로 만들고 지우는 것은 그 컴퓨터의 앱이고(정한 git 명령, AI 없음), 이 줄은 어디까지 됐는지를 든다.
//   making → ready · failed, ready · failed → removing → removed · ready(앱이 거절), failed · removed → making(다시 만들기)
// 나눈 일의 사본(O4a, 5s)은 일이 끝나면 앱이 세션의 사본에 합친다: merge가 waiting · checking이면 앱의 답을 기다리는 중.
// 고르지 않은 후보의 사본(O4b, 5t)은 합치지 않고 치운다: closing → passed(브랜치만 남음) · left(비밀 파일 등이 남음)
export class Workspace extends TableEntity<WorkspaceRow, WorkspaceNew> {
  static readonly CHANGED = 'hub.workspace.changed';
  /** 컴퓨터마다 남겨 둘 수 있는 사본의 수 */
  static readonly MAX = 20;
  private static readonly ERROR_MAX = 500;

  static open(spaceId: string, ask: WorkspaceAsk, now: Date): Workspace {
    return new Workspace(
      {
        id: ask.id,
        space_id: spaceId,
        hub_id: ask.hubId,
        chat_id: ask.chatId,
        source: ask.source,
        from_ref: ask.from,
        branch: ask.branch,
        from_remote: ask.fetch,
        repo: ask.repo,
        task_id: ask.taskId,
        parent_id: ask.parentId,
        merge_files: [],
        state: 'making',
        created_at: now,
        updated_at: now,
      },
      true,
    );
  }

  static restore(row: WorkspaceRow): Workspace {
    return new Workspace(row);
  }

  /** 사본을 하나 더 둘 수 있는가 */
  static assertRoom(count: number): void {
    if (count >= Workspace.MAX)
      throw new RuleViolation(
        `사본은 컴퓨터마다 ${Workspace.MAX}개까지예요. 다 쓴 사본을 지워 주세요`,
      ).because('workspace_limit');
  }

  /** 원본 폴더의 쓰기 권한이 지금도 있는가 (사본의 권한은 원본을 따른다) */
  static assertGranted(folders: readonly HubFolder[], source: string): void {
    if (HubFolders.modeOf(folders, source) !== 'write')
      throw new RuleViolation('그 폴더에 파일 쓰기 권한이 없어요').because('work_dir_not_granted');
  }

  /** 앱의 답. 기다리던 답이 아니면(이미 정해짐) 두고 false */
  settle(report: WorkspaceReport, now: Date): boolean {
    if (report.merge !== null) return this.gathered(report, report.merge, now);
    const making = this.row.state === 'making';
    if (!making && this.row.state !== 'removing') return false;
    if (making && report.state === 'removed') return false;
    this.put('state', report.state);
    if (report.path !== null) this.put('path', report.path);
    if (report.base !== null) this.put('base', report.base);
    this.put('error', report.error?.slice(0, Workspace.ERROR_MAX) ?? null);
    // 만드는 사이에 고르지 않기로 한 사본: 만들지 못했으면 치울 것이 없다
    if (making && report.state === 'failed' && this.row.merge === 'closing')
      this.put('merge', 'passed');
    this.changed(now);
    return true;
  }

  /**
   * 나눈 일의 사본을 세션의 사본에 합치기 시작 (O4a). check면 새로 합치지 않고 어디까지 됐는지만 본다.
   * 이미 사라진 사본이면 앱에 묻지 않고 남김으로 끝낸다 (기다리는 쪽이 멈추지 않게)
   */
  gather(check: boolean, now: Date): void {
    if (this.row.parent_id === null || this.gathering) return;
    if (this.row.state === 'ready') {
      this.put('merge', check ? 'checking' : 'waiting');
      this.put('updated_at', now);
      return;
    }
    this.put('merge', this.row.merge ?? 'left');
    this.changed(now);
  }

  /**
   * 고르지 않은 후보의 사본을 치우기 시작 (O4b): 앱이 남은 변경을 브랜치에 커밋하고 폴더만 지운다.
   * 만드는 중이면 다 만든 뒤에 치우고, 이미 없는 사본이면 묻지 않고 끝낸다
   */
  close(now: Date): void {
    if (this.row.parent_id === null || this.gathering) return;
    const { state } = this.row;
    if (state === 'ready' || state === 'making') {
      this.put('merge', 'closing');
      this.put('updated_at', now);
      return;
    }
    this.put('merge', 'passed');
    this.changed(now);
  }

  /** 앱의 답을 기다리는가 */
  get waiting(): boolean {
    return this.row.state === 'making' || this.row.state === 'removing' || this.gathering;
  }

  private get gathering(): boolean {
    return ['waiting', 'checking', 'closing'].includes(this.row.merge ?? '');
  }

  private gathered(report: WorkspaceReport, merge: GatherReport, now: Date): boolean {
    if (!this.gathering) return false;
    this.put('merge', merge.state);
    this.put('merge_files', [...merge.files]);
    this.put('error', report.error?.slice(0, Workspace.ERROR_MAX) ?? null);
    if (report.state === 'removed') this.put('state', 'removed');
    this.changed(now);
    return true;
  }

  /** 다시 만들기: 만들지 못했거나 지운 사본만. 같은 브랜치가 남아 있으면 앱이 그 브랜치를 쓴다 */
  retry(now: Date): void {
    if (this.row.parent_id !== null)
      throw new RuleViolation(
        '나눈 일의 사본은 다시 만들지 않아요. 대화에서 다시 맡겨 주세요',
      ).because('workspace_part');
    if (this.row.state !== 'failed' && this.row.state !== 'removed')
      throw new Conflict('이미 있는 사본이에요').because('workspace_busy');
    this.put('state', 'making');
    this.put('error', null);
    this.changed(now);
  }

  /** 지우기 시작. busy: 그 대화의 일이 지금 도는가 */
  remove(busy: boolean, now: Date): void {
    if (busy)
      throw new Conflict('이 사본에서 일하는 중이에요. 끝나거나 멈춘 뒤에 지워 주세요').because(
        'workspace_busy',
      );
    if ((this.row.state !== 'ready' && this.row.state !== 'failed') || this.gathering)
      throw new Conflict('만들거나 합치거나 지우는 중이에요').because('workspace_busy');
    this.put('state', 'removing');
    this.changed(now);
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get hubId(): string {
    return this.row.hub_id;
  }

  get chatId(): string {
    return this.row.chat_id;
  }

  get source(): string {
    return this.row.source;
  }

  /** 앱에 보내는 workspace.make · workspace.remove · workspace.gather · workspace.close의 data */
  message(confirm = false): { type: string; data: Record<string, unknown> } {
    const { id, source, branch, from_ref: from, path, repo } = this.row;
    if (this.row.state === 'removing')
      return {
        type: 'workspace.remove',
        data: { workspaceId: id, path: path ?? null, confirm },
      };
    const parentId = this.row.parent_id ?? null;
    const made = this.row.state !== 'making';
    if (made && this.row.merge === 'closing')
      return { type: 'workspace.close', data: { workspaceId: id } };
    if (made && this.gathering)
      return {
        type: 'workspace.gather',
        data: { workspaceId: id, parentId, check: this.row.merge === 'checking' },
      };
    const parent = parentId === null ? {} : { parent: parentId };
    const remote = this.row.from_remote ? { fetch: true, repo: repo ?? null } : {};
    return {
      type: 'workspace.make',
      data: { workspaceId: id, source, branch, from: from ?? null, ...parent, ...remote },
    };
  }

  private changed(now: Date): void {
    this.put('updated_at', now);
    this.record(
      new DomainEvent(Workspace.CHANGED, 1, this.row.space_id, {
        workspaceId: this.row.id,
        chatId: this.row.chat_id,
        state: this.row.state,
        taskId: this.row.task_id ?? null,
        merge: this.row.merge ?? null,
        files: [...(this.row.merge_files ?? [])],
        error: this.row.error ?? null,
      }),
    );
  }
}
