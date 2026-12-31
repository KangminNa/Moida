import { Injectable } from '@nestjs/common';
import type { Actor } from '../base/actor';
import { RuleViolation } from '../base/errors';

/** 그 컴퓨터에서 사람이 준 파일 권한 하나. path가 ''이면 파일 손 전체 */
export interface HubFolder {
  path: string;
  mode: 'read' | 'write';
}

/** 사본 하나에서 앱이 마지막으로 돌린 테스트 (O4c). 상태의 값은 hub.checks의 것 */
export interface HubCheck {
  readonly state: string;
  readonly ms: number | null;
  readonly error: string | null;
  /** 후보가 고친 테스트 파일 수 */
  readonly testFiles: number | null;
  /** 시작한 상태에서 돌린 것의 상태. 돌리지 않았으면 null */
  readonly baseline: string | null;
  /** 돌린 뒤 코드가 바뀌었는가. 컴퓨터가 꺼져 있어 모르면 null */
  readonly stale: boolean | null;
}

/** 허브를 가진 모듈(hub)이 주는 창구 */
export interface HubFolderDesk {
  /** 그 허브의 살아 있는 파일 권한 (거두거나 그 컴퓨터에서 끈 것 빼고). 없는 허브면 NotFound */
  granted(actor: Actor, hubId: string): Promise<HubFolder[]>;
  /** 관리자의 컴퓨터인가 (스케줄을 할 컴퓨터, 8r장). 팀원의 컴퓨터 · 없는 컴퓨터면 false */
  owned(spaceId: string, hubId: string): Promise<boolean>;
  /** 그 컴퓨터에 저장소 사본을 more개(기본 하나) 더 둘 수 있는가 (O2). 넘으면 RuleViolation workspace_limit */
  assertCopyRoom(actor: Actor, hubId: string, more?: number): Promise<void>;
  /**
   * 그 컴퓨터가 켜져 있고 앱이 나눈 일의 사본을 만들고 합칠 줄 아는가 (O4a). 연결을 쥔 서버 프로세스만 안다: 이벤트
   * 처리기(에이전트 프로세스)에서는 늘 false라 canSplit으로 묻는다
   */
  splits(hubId: string): boolean;
  /**
   * 그 컴퓨터의 앱이 마지막으로 붙었을 때 나눈 일의 사본을 만들고 합칠 줄 안다고 했는가. 꺼져 있어도 답한다 (사본은 다시
   * 붙을 때 만든다). 아직 알리지 않았으면 null
   */
  canSplit(hubId: string): Promise<boolean | null>;
  /** 그 세션의 사본(parentId)에서 갈라진 후보들의 테스트를 돌릴 수 있는가 (O4c). 422 check_unset · shell_not_granted, 409 offline */
  assertChecks(actor: Actor, parentId: string): Promise<void>;
  /** 준비된 사본의 경로 (O2). 만드는 중 · 실패 · 지움이면 null */
  copyPath(spaceId: string, workspaceId: string): Promise<string | null>;
  /** 사본의 마지막 테스트 (O4c). 한 번도 돌리지 않았으면 null */
  checkOf(spaceId: string, workspaceId: string): Promise<HubCheck | null>;
}

// 작업 폴더 (L1 2026-12-20, docs/허브.md 5k장): 대화가 고른 컴퓨터의 폴더 하나에서 앱 안의 Moda가 일한다.
// 대화는 task, 권한은 hub의 표라 hub가 창구를 한 번 등록한다 (HubDevices와 같은 방향. platform은 권한이 무엇인지 모른다)
@Injectable()
export class HubFolders {
  private desk: HubFolderDesk | null = null;

  register(desk: HubFolderDesk): void {
    if (this.desk) throw new Error('허브 폴더 창구는 한 곳만 등록해요');
    this.desk = desk;
  }

  granted(actor: Actor, hubId: string): Promise<HubFolder[]> {
    return this.open().granted(actor, hubId);
  }

  /** 스케줄을 할 컴퓨터 (2026-12-31, docs/허브.md 8r장) */
  owned(spaceId: string, hubId: string): Promise<boolean> {
    return this.open().owned(spaceId, hubId);
  }

  /** 작업 공간 (O2 2026-12-22, docs/허브.md 5n): 새 대화를 열기 전에 사본의 수를 본다 */
  assertCopyRoom(actor: Actor, hubId: string, more = 1): Promise<void> {
    return this.open().assertCopyRoom(actor, hubId, more);
  }

  /** 나눠 맡기기 (O4a 2026-12-23, docs/허브.md 5s) */
  splits(hubId: string): boolean {
    return this.open().splits(hubId);
  }

  canSplit(hubId: string): Promise<boolean | null> {
    return this.open().canSplit(hubId);
  }

  /** 후보마다 같은 테스트 (O4c 2026-12-23, docs/허브.md 5u) */
  assertChecks(actor: Actor, parentId: string): Promise<void> {
    return this.open().assertChecks(actor, parentId);
  }

  copyPath(spaceId: string, workspaceId: string): Promise<string | null> {
    return this.open().copyPath(spaceId, workspaceId);
  }

  checkOf(spaceId: string, workspaceId: string): Promise<HubCheck | null> {
    return this.open().checkOf(spaceId, workspaceId);
  }

  private open(): HubFolderDesk {
    if (!this.desk) throw new Error('허브 폴더 창구를 등록한 모듈이 없어요');
    return this.desk;
  }

  /** 폴더 경로를 권한의 대상과 같은 모양으로: 절대 경로, \ → /, 끝 / 없이, .. 없이, 500자까지 */
  static normalize(raw: string): string {
    const path = raw.trim().replace(/\\/g, '/').replace(/\/+$/, '');
    if (!/^(\/|[A-Za-z]:\/)/.test(`${path}/`) || path.split('/').includes('..'))
      throw new RuleViolation('폴더는 절대 경로여야 해요 (.. 없이)').because('work_dir_invalid');
    if (path.length > 500)
      throw new RuleViolation('폴더 경로는 500자까지예요').because('work_dir_invalid');
    return path === '' ? '/' : path;
  }

  /** 권한 하나가 그 폴더를 덮는가 (앱의 Permits.covers와 같은 규칙) */
  static covers(granted: string, path: string): boolean {
    if (granted === '') return true;
    if (granted === '/') return path.startsWith('/');
    return path === granted || path.startsWith(`${granted}/`);
  }

  /** 그 폴더를 덮는 가장 센 권한. 없으면 null */
  static modeOf(folders: readonly HubFolder[], path: string): HubFolder['mode'] | null {
    let mode: HubFolder['mode'] | null = null;
    for (const f of folders) {
      if (!HubFolders.covers(f.path, path)) continue;
      if (f.mode === 'write') return 'write';
      mode = 'read';
    }
    return mode;
  }
}
