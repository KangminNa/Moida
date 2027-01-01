import type {
  GrantRow,
  HubRow,
  ScriptRow,
  ShareRequestRow,
  ShareRow,
  SiteRow,
} from '../hub.tables';

/** 사람 id → 이름 (platform TeamNames). 웹이 이 파일의 타입을 가져가므로 platform을 불러오지 않는다 */
export interface PersonNames {
  nameOf(personId: string | null): string | null;
}

// 허브의 읽기 모양 (관리자 화면 · Moda의 hub_list). 웹이 `import type`으로 가져온다.
// online은 표가 아니라 서버 메모리(HubLinks)의 연결이다

/** 더한 사이트에 딸린 것 */
export interface HubSite {
  /** 배워 둔 읽기 API의 이름 */
  readonly reads: readonly string[];
  /** 새것을 확인하는 사이 (분). 확인하지 않으면 null */
  readonly watch_minutes: number | null;
}

/** 허브 하나와 그 허브의 살아 있는 권한 */
export class HubView {
  constructor(
    private readonly row: Readonly<HubRow>,
    /** 거두지 않은 권한 (그 컴퓨터의 답을 기다리는 것도) */
    private readonly given: readonly Readonly<GrantRow>[],
    /** 사람이 더한 사이트 (docs/MCP.md 13장) */
    private readonly sites: readonly Readonly<SiteRow & HubSite>[],
    /** 팀 사람에게 준 살아 있는 허락 (O5b) */
    private readonly shares: readonly Readonly<ShareRow>[],
    /** 주인의 답을 기다리는 요청 (O5b) */
    private readonly asks: readonly Readonly<ShareRequestRow>[],
    private readonly me: string | null,
    private readonly names: PersonNames,
    private readonly online: boolean,
    /** 지금 하는 일: 끝나지 않은 가장 최근 스크립트 */
    private readonly now: Readonly<ScriptRow> | null,
    /** 그 컴퓨터의 사람이 1분 안에 손댔는가 (메모리, 모르면 null, 5i) */
    private readonly inUse: boolean | null,
    /** 다 보이는가. 아니면 허락받은 남의 컴퓨터라 권한 · 도는 명령 · 남이 시킨 일은 뺀다 (2026-12-26, docs/팀.md 1장) */
    private readonly whole: boolean,
  ) {}

  toJSON() {
    const r = this.row;
    const given = this.whole ? this.given : [];
    const now = this.whole || this.isMine(this.now) ? this.now : null;
    const [grants, waits] = [true, false].map((on) =>
      given.filter((g) => (g.confirmed_at !== null) === on),
    ) as [Readonly<GrantRow>[], Readonly<GrantRow>[]];
    return {
      id: r.id,
      /** 이 컴퓨터를 연결한 팀원 (api/members의 id). null이면 관리자 (O5a) */
      ownerId: r.owner_id,
      mine: r.owner_id === this.me,
      /** 그 사람의 이름. 혼자 쓰면 null (O5b: Moda가 누구의 컴퓨터인지 안다) */
      ownerName: this.names.nameOf(r.owner_id),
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
      procs: (this.whole && Array.isArray(r.procs) ? r.procs : []) as {
        id: string;
        name: string;
        command: string;
        startedAt: string;
      }[],
      /** 지금 하는 일. 없으면 쉬는 중 (H1d) */
      now: now && {
        scriptId: now.id,
        goal: now.goal,
        /** sent · running · escalated(Moda에게 묻는 중) */
        status: now.status,
        dryRun: now.dry_run,
        /** server · local(앱 안의 Moda가 pc_*로 바로, M3) */
        origin: now.origin,
        /** 주인이 아닌 사람이 허락받아 시킨 일이면 그 사람 (O5b) */
        guest: now.guest ? { personId: now.asked_by, name: this.names.nameOf(now.asked_by) } : null,
        waiting: now.waiting,
        startedAt: now.started_at?.toISOString() ?? null,
      },
      /** 끝나지 않은 일이 있다. now가 null인데 true면 남이 시킨 일이라 내용은 보이지 않는다 */
      busy: this.now !== null,
      grants: grants.map((g) => ({
        id: g.id,
        hand: g.hand,
        /** 빈칸이면 그 손 전체 */
        target: g.target,
        mode: g.mode,
        /** 그 컴퓨터에서 껐다 (웹에서 다시 켤 수 있다) */
        localOff: g.local_off_at !== null,
        createdAt: g.created_at.toISOString(),
      })),
      /** 그 컴퓨터의 앱에서 허용하기를 기다리는 권한 (5z-4장). 허용할 때까지 꺼져 있다 */
      waits: waits.map((g) => ({
        id: g.id,
        hand: g.hand,
        target: g.target,
        mode: g.mode,
        createdAt: g.created_at.toISOString(),
      })),
      /** 그 컴퓨터의 Chrome으로 쓰는 사이트 (docs/MCP.md 13장). 이름으로 말하면 이 주소를 연다 */
      sites: (this.whole ? this.sites : []).map((s) => ({
        id: s.id,
        name: s.name,
        url: s.url,
        site: s.site,
        reads: s.reads,
        watchMinutes: s.watch_minutes,
      })),
      /** 팀 사람에게 준 허락 (O5b). personId가 null이면 관리자, until이 null이면 거둘 때까지 */
      shares: this.shares.map((s) => ({
        id: s.id,
        personId: s.person_id,
        name: this.names.nameOf(s.person_id),
        hand: s.hand,
        target: s.target,
        mode: s.mode,
        until: s.expires_at?.toISOString() ?? null,
      })),
      asks: this.asks.map((a) => askOf(a, this.names)),
    };
  }

  /** 내가 허락받아 시킨 일인가 */
  private isMine(script: Readonly<ScriptRow> | null): boolean {
    return script?.guest === true && script.asked_by === this.me;
  }
}

/** 주인의 답을 기다리는 요청 한 줄 */
function askOf(a: Readonly<ShareRequestRow>, names: PersonNames) {
  return {
    id: a.id,
    name: names.nameOf(a.person_id),
    hand: a.hand,
    target: a.target,
    mode: a.mode,
    term: a.term,
    reason: a.reason,
  };
}

/** 허락받지 않은 남의 컴퓨터: 요청할 수 있게 이름과 주인, 내가 보낸 요청만 (2026-12-26) */
export class HubOtherView {
  constructor(
    private readonly row: Readonly<Pick<HubRow, 'id' | 'name' | 'owner_id'>>,
    private readonly asks: readonly Readonly<ShareRequestRow>[],
    private readonly names: PersonNames,
  ) {}

  toJSON() {
    return {
      id: this.row.id,
      name: this.row.name,
      ownerId: this.row.owner_id,
      ownerName: this.names.nameOf(this.row.owner_id),
      asks: this.asks.map((a) => askOf(a, this.names)),
    };
  }
}

/** 허브 목록. others는 허락받지 않은 남의 컴퓨터 (관리자에게는 늘 빈 목록) */
export class HubListView {
  constructor(
    private readonly hubs: readonly HubView[],
    private readonly others: readonly HubOtherView[],
  ) {}

  toJSON() {
    return { hubs: this.hubs.map((h) => h.toJSON()), others: this.others.map((h) => h.toJSON()) };
  }
}
