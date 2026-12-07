import type { BuildPartView } from './integration-views';
import { PlanPartView } from './plan-views';
import type { ClickPlanRow, ClickRow, HelpRow, IntegrationRow, ShotRow, SiteRow } from './tables';

// 브라우저 작업 · 결재된 클릭 · 화면이 내보내는 모양. 콘솔(관리자)은 camelCase, 러너 · 에이전트(MCP)는 snake_case.
// 화면 그림(bytea)은 목록에 싣지 않는다: 하나를 열 때만 base64로.

/** 화면 줄에서 그림을 뺀 것 (목록은 그림 없이 읽는다) */
export type ShotMeta = Omit<ShotRow, 'image'>;

/**
 * browser_job의 답: 사이트 일(mode는 늘 site, 옛 러너를 위해 남긴다), 사이트의 값, 로그인이 필요한지, 앞에서 붙잡은 페이지,
 * 사이트 도구를 굳히는 일이면 그 몫(build, 2026-11-16). 굳히기도 사이트 일이라 build를 모르는 러너는 보통 사이트 일로 돈다
 */
export class JobView {
  constructor(
    private readonly site: Readonly<SiteRow>,
    private readonly held: Readonly<ClickRow> | null,
    private readonly build: BuildPartView | null = null,
    /** 승인된 누르기 계획 (F2, 2026-11-21) */
    private readonly plan: Readonly<ClickPlanRow> | null = null,
    /** 승인 뒤 파일을 넣은 마지막 칸 (이어서 도는 실행이 그 탭에서 이어 간다, 2026-11-30) */
    private readonly uploaded: Readonly<ClickRow> | null = null,
    /** 같이 하기에서 "이어서 하기"로 돌아온 실행이면 그 탭 (2026-11-30) */
    private readonly helped: Readonly<HelpRow> | null = null,
    /** "이 화면에서 해 줘"로 맡긴 일이면 그 탭 (B3, 2026-12-05) */
    private readonly here: { tab: string; url: string } | null = null,
  ) {}

  toJSON() {
    const { site, held, helped } = this;
    return {
      mode: 'site',
      site: {
        id: site.id,
        version: site.version,
        name: site.name,
        start_url: site.start_url,
        origins: site.origins,
      },
      login_needed: site.login_needed_at != null,
      held: held ? { click_id: held.id, page_url: held.page_url, tab_id: held.tab_id } : null,
      build: this.build?.toJSON() ?? null,
      click_plan: this.plan ? new PlanPartView(this.plan).toJSON() : null,
      uploaded: this.uploaded
        ? {
            click_id: this.uploaded.id,
            page_url: this.uploaded.page_url,
            tab_id: this.uploaded.tab_id,
            field: this.uploaded.name,
            files: (Array.isArray(this.uploaded.files) ? this.uploaded.files : []).map((f) =>
              String((f as { name?: unknown }).name ?? ''),
            ),
          }
        : null,
      helped: helped
        ? { page_url: helped.page_url, tab_id: helped.tab_id, reason: helped.reason }
        : null,
      here: this.here ? { tab_id: this.here.tab, page_url: this.here.url } : null,
    };
  }
}

/** browser_sites의 답 (에이전트가 사이트를 고를 때): 결재 · 위임의 target_id · target_version으로 쓴다 */
export class AgentSitesView {
  constructor(
    private readonly sites: readonly Readonly<SiteRow>[],
    /** 사이트마다 켜진 사이트 도구 (2026-11-21: 있으면 브라우저 대신 도구를 먼저 쓴다. 위임 지킴이가 지킨다) */
    private readonly tools: ReadonlyMap<string, readonly Readonly<IntegrationRow>[]>,
    /** open으로 연 사이트의 id (없으면 null) */
    private readonly opened: string | null = null,
  ) {}

  toJSON() {
    return {
      opened_site_id: this.opened,
      sites: this.sites.map((s) => ({
        id: s.id,
        version: s.version,
        name: s.name,
        start_url: s.start_url,
        origins: s.origins,
        login_needed: s.login_needed_at !== null,
        tools: (this.tools.get(s.id) ?? []).map((t) => ({
          name: t.name,
          title: t.title,
          mode: t.mode,
        })),
      })),
    };
  }
}

/** 위임 지킴이의 답 (코어가 버린다): 그 사이트의 켜진 도구 이름 */
export class DelegationGuardedView {
  constructor(private readonly tools: readonly string[]) {}

  toJSON() {
    return { ok: true, tools: this.tools };
  }
}

/** browser_click_hold의 답: 결재(browser.site.publish)의 대상 browser_click · id · 판 */
export class HeldView {
  constructor(private readonly row: Readonly<ClickRow>) {}

  toJSON() {
    return { click_id: this.row.id, version: this.row.version };
  }
}

/** browser_login_needed의 답: 결재(browser.site.login)의 대상 browser_site · id · 판, 로그인 카드에 칸을 띄웠는지 */
export class LoginNoticedView {
  constructor(
    private readonly site: Readonly<SiteRow>,
    /** 로그인 카드에 칸을 띄웠다 (믿는 출처 · 확인한 칸) */
    private readonly card = false,
  ) {}

  toJSON() {
    return {
      site_id: this.site.id,
      site_version: this.site.version,
      site_name: this.site.name,
      login_card: this.card,
    };
  }
}

/** browser_origins_needed의 답: 결재(browser.site.origins)의 대상 browser_site · id · 판과 더할 출처 (2026-11-29) */
export class OriginsAskedView {
  constructor(
    private readonly site: Readonly<SiteRow>,
    private readonly origins: readonly string[],
  ) {}

  toJSON() {
    return {
      site_id: this.site.id,
      site_version: this.site.version,
      site_name: this.site.name,
      origins: this.origins,
    };
  }
}

/** browser_click_next의 답: 이 러너가 누를 클릭 하나 (없으면 null) */
export class NextClickView {
  constructor(private readonly row: Readonly<ClickRow> | null) {}

  toJSON() {
    const r = this.row;
    return {
      click: r
        ? {
            id: r.id,
            version: r.version,
            task_id: r.task_id,
            tab_id: r.tab_id,
            page_url: r.page_url,
            role: r.role,
            name: r.name,
            nth: r.nth,
            fingerprint: r.fingerprint,
            checks: r.checks,
            /** 승인 뒤 올릴 파일 (있으면 누르지 않고 이 칸에 넣는다, 2026-11-30) */
            files: Array.isArray(r.files) ? r.files : null,
          }
        : null,
    };
  }
}

/** browser_click_save의 답 */
export class ClickSavedView {
  constructor(private readonly row: Readonly<ClickRow>) {}

  toJSON() {
    return { id: this.row.id, status: this.row.status };
  }
}

/** browser_shot_save의 답 */
export class ShotSavedView {
  constructor(
    private readonly id: string,
    private readonly seq: number,
  ) {}

  toJSON() {
    return { id: this.id, seq: this.seq };
  }
}

/** 화면 하나의 머리 (콘솔 목록) */
export class ShotView {
  constructor(private readonly row: Readonly<ShotMeta>) {}

  toJSON() {
    const r = this.row;
    return {
      id: r.id,
      taskId: r.task_id,
      clickId: r.click_id,
      kind: r.kind,
      seq: r.seq,
      url: r.url,
      title: r.title,
      createdAt: r.created_at.toISOString(),
    };
  }
}

/** 작업의 화면 목록 (콘솔) */
export class ShotListView {
  constructor(private readonly rows: readonly Readonly<ShotMeta>[]) {}

  toJSON() {
    return { shots: this.rows.map((r) => new ShotView(r).toJSON()) };
  }
}

/** 화면 하나와 그림 (콘솔) */
export class ShotImageView {
  constructor(private readonly row: Readonly<ShotRow>) {}

  toJSON() {
    const r = this.row;
    return {
      ...new ShotView(r).toJSON(),
      mime: r.mime,
      image: r.image.toString('base64'),
    };
  }
}

/** 결재된 클릭 하나 (콘솔 목록) */
export class ClickView {
  constructor(
    private readonly row: Readonly<ClickRow>,
    private readonly siteName: string | null,
  ) {}

  toJSON() {
    const r = this.row;
    const box = r.box as { x?: number; y?: number; width?: number; height?: number } | null;
    return {
      id: r.id,
      taskId: r.task_id,
      siteId: r.site_id,
      siteName: this.siteName,
      /** 콘솔 화면에서 그 탭을 고를 때 */
      tabId: r.tab_id,
      pageUrl: r.page_url,
      pageTitle: r.page_title,
      role: r.role,
      name: r.name,
      nth: r.nth,
      box: {
        x: Number(box?.x ?? 0),
        y: Number(box?.y ?? 0),
        width: Number(box?.width ?? 0),
        height: Number(box?.height ?? 0),
      },
      note: r.note,
      /** 누르기 전 확인한 내용 (화면의 글자. 누르기 직전에 다시 본다) */
      checks: r.checks,
      /** 사람이 넣을 칸 (개인정보 규칙 ①): 관리자가 승인 카드의 화면에서 직접 넣은 뒤 승인한다. AI는 넣지 않는다 */
      humanFields: r.human_fields,
      /** 승인 뒤 이 칸에 넣을 파일 (올리기, 2026-11-30). 클릭이면 null */
      files: Array.isArray(r.files)
        ? (r.files as { output_id: string; name: string; size: number; mime: string }[]).map(
            (f) => ({ outputId: f.output_id, name: f.name, size: f.size, mime: f.mime }),
          )
        : null,
      status: r.status,
      reason: r.reason,
      afterUrl: r.after_url,
      /**
       * 누른 뒤 확인 (L3): 러너가 누른 화면에서 고른 상태(auth: 결제 · 본인 인증 화면, done: 결과) · 예약 · 주문 번호 · 페이지 제목.
       * 확인하지 못했거나 누르기 전이면 null
       */
      confirm: r.confirm_state
        ? { state: r.confirm_state, reference: r.confirm_ref, title: r.confirm_title }
        : null,
      version: r.version,
      createdAt: r.created_at.toISOString(),
      decidedAt: r.decided_at?.toISOString() ?? null,
      clickedAt: r.clicked_at?.toISOString() ?? null,
    };
  }
}

/** 클릭 목록 (콘솔) */
export class ClickListView {
  constructor(private readonly clicks: readonly ClickView[]) {}

  toJSON() {
    return { clicks: this.clicks.map((c) => c.toJSON()) };
  }
}

/** 클릭 하나 (콘솔 · 결재 화면): 멈춘 화면과 누른 뒤(또는 바뀐) 화면, 그 작업의 단계 화면 목록 */
export class ClickDetailView {
  constructor(
    private readonly click: ClickView,
    private readonly before: Readonly<ShotRow> | null,
    private readonly after: Readonly<ShotRow> | null,
    private readonly shots: readonly Readonly<ShotMeta>[],
  ) {}

  toJSON() {
    return {
      ...this.click.toJSON(),
      beforeImage: this.before?.image.toString('base64') ?? null,
      afterImage: this.after?.image.toString('base64') ?? null,
      afterKind: this.after?.kind ?? null,
      shots: this.shots.map((s) => new ShotView(s).toJSON()),
    };
  }
}
