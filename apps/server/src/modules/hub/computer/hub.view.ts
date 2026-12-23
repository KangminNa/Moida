import type { GrantRow, HubRow, ScriptRow } from '../hub.tables';

// 허브의 읽기 모양 (관리자 화면 · Moda의 hub_list). 웹이 `import type`으로 가져온다.
// online은 표가 아니라 서버 메모리(HubLinks)의 연결이다

/** 허브 하나와 그 허브의 살아 있는 권한 */
export class HubView {
  constructor(
    private readonly row: Readonly<HubRow>,
    private readonly grants: readonly Readonly<GrantRow>[],
    private readonly online: boolean,
    /** 지금 하는 일: 끝나지 않은 가장 최근 스크립트 */
    private readonly now: Readonly<ScriptRow> | null,
    /** 그 컴퓨터의 사람이 1분 안에 손댔는가 (메모리, 모르면 null, 5i) */
    private readonly inUse: boolean | null,
  ) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      /** 이 컴퓨터를 연결한 팀원 (api/members의 id). null이면 관리자 (O5a) */
      ownerId: r.owner_id,
      name: r.name,
      os: r.os,
      arch: r.arch,
      appVersion: r.app_version,
      hands: r.hands,
      /** 빠른 모델(L2)이 떠 있는가: 아니면 exact 단계만 */
      l2Ready: r.l2_ready,
      l2Model: r.l2_model,
      paused: r.paused,
      online: this.online,
      /** 사람이 쓰는 중이면 데스크톱 일은 배경 창 모드로 (docs/허브.md 5i) */
      inUse: this.inUse,
      lastSeenAt: r.last_seen_at?.toISOString() ?? null,
      version: r.version,
      /** 허브에서 도는 오래 도는 명령 (shell.start, H3b). 멈추기는 POST api/hubs/:id/procs/:procId/stop */
      procs: (Array.isArray(r.procs) ? r.procs : []) as {
        id: string;
        name: string;
        command: string;
        startedAt: string;
      }[],
      /** 지금 하는 일. 없으면 쉬는 중 (H1d) */
      now: this.now && {
        scriptId: this.now.id,
        goal: this.now.goal,
        /** sent · running · escalated(Moda에게 묻는 중) */
        status: this.now.status,
        dryRun: this.now.dry_run,
        /** server · local(앱 안의 Moda가 pc_*로 바로, M3) */
        origin: this.now.origin,
        waiting: this.now.waiting,
        startedAt: this.now.started_at?.toISOString() ?? null,
      },
      grants: this.grants.map((g) => ({
        id: g.id,
        hand: g.hand,
        /** 빈칸이면 그 손 전체 */
        target: g.target,
        mode: g.mode,
        /** 그 컴퓨터에서 껐다 (웹에서 다시 켤 수 있다) */
        localOff: g.local_off_at !== null,
        createdAt: g.created_at.toISOString(),
      })),
    };
  }
}

/** 허브 목록 */
export class HubListView {
  constructor(private readonly hubs: readonly HubView[]) {}

  toJSON() {
    return { hubs: this.hubs.map((h) => h.toJSON()) };
  }
}
