import { ButtonRef } from './browser-page';
import type { Json } from './json';
import { ToolRefused } from './mcp-client';
import { SiteBuildPlan } from './site-build';

/** 브라우저 작업의 사이트 (browser_job). 결재 · 로그인 필요의 대상이다 */
export class BrowseSite {
  constructor(
    readonly id: string,
    readonly version: number,
    readonly name: string,
    readonly startUrl: string,
    /** 브라우저가 요청할 수 있는 출처 (Playwright MCP의 --allowed-origins) */
    readonly origins: readonly string[],
  ) {}
}

/** 클릭 결재에서 고쳐 달라로 다시 온 일이면 앞에서 붙잡은 페이지 */
export class HeldPage {
  constructor(
    readonly clickId: string,
    readonly pageUrl: string,
    readonly tabId: string,
  ) {}
}

/** 승인 뒤 파일을 넣은 마지막 칸 (2026-11-30): 이어서 도는 실행은 그 탭에서 이어 간다 */
export class UploadedPage {
  constructor(
    readonly pageUrl: string,
    readonly tabId: string,
    /** 파일 칸의 이름 */
    readonly field: string,
    /** 넣은 파일 이름 */
    readonly files: readonly string[],
  ) {}

  /** 지시문 틀 site의 uploaded 한 줄 */
  get line(): string {
    return `${this.field} 칸에 ${this.files.join(', ')} (${this.pageUrl})`;
  }
}

/** 같이 하기에서 "이어서 하기"로 돌아온 실행 (2026-11-30): 남긴 탭에서 이어 간다 */
export class HelpedPage {
  constructor(
    readonly pageUrl: string,
    readonly tabId: string,
    /** 멈췄던 까닭 */
    readonly reason: string,
  ) {}

  /** 지시문 틀 site의 helped 한 줄 (지금 주소는 탭에서 다시 읽은 것) */
  line(now: string | null): string {
    return `멈췄던 까닭 "${this.reason}", 지금 탭 주소 ${now ?? this.pageUrl}`;
  }
}

/** 이 화면 (B3, 2026-12-05): 관리자가 맡길 때 보던 탭. 러너가 그 탭이 아직 있고 사이트의 출처인지 다시 본다 */
export class HerePage {
  constructor(
    readonly tabId: string,
    readonly pageUrl: string,
  ) {}
}

/** 승인된 누르기 계획 (F2, 2026-11-21): 이 실행에서 AI가 browser_press로 요청하면 러너가 누른다 */
export class ClickPlan {
  constructor(
    readonly id: string,
    readonly summary: string,
    /** 남은 횟수 */
    readonly left: number,
  ) {}
}

// browser_job의 답: 러너가 빌린 browse 작업이 어디서 도는지 (browser-tabs 패키지가 작업의 대상으로 정한다).
// 사이트 일(대상 browser_site · browser_click)의 사이트 값과 로그인 필요. 대상 없는 일은 받지 않는다 (B4).
// 서버가 걸렀지만 러너도 출처 모양만 본다: http(s)://호스트[:포트], 경로 없음
export class BrowseJob {
  private static readonly ORIGIN = /^https?:\/\/[^/\s;]+$/i;
  /** 대상 없는 browse 일의 실패 까닭 */
  static readonly NO_EXPLORE = '둘러보기는 없앴어요. 사이트를 골라 맡겨요';

  private constructor(
    readonly site: BrowseSite,
    readonly loginNeeded: boolean,
    readonly held: HeldPage | null,
    /** 사이트 도구를 굳히는 일이면 그 몫 (2026-11-16 MCP 2단계, SiteBuild) */
    readonly build: SiteBuildPlan | null = null,
    /** 승인된 누르기 계획 (옛 서버는 없다) */
    readonly clickPlan: ClickPlan | null = null,
    /** 승인 뒤 파일을 넣은 마지막 칸 (옛 서버는 없다) */
    readonly uploaded: UploadedPage | null = null,
    /** 같이 하기에서 이어서 하기 (옛 서버는 없다) */
    readonly helped: HelpedPage | null = null,
    /** 이 화면에서 해 줘 (B3, 옛 서버는 없다) */
    readonly here: HerePage | null = null,
  ) {}

  static from(body: Json): BrowseJob {
    // 대상 없는 일(둘러보기)은 2026-12-06 B4에 없앴다: 새 서버는 browser_job에서 거절하고, 옛 서버의 답도 여기서 막는다
    if (!body.field('site')) throw new ToolRefused('rule', BrowseJob.NO_EXPLORE);
    const site = body.child('site');
    const held = body.field('held') ? body.child('held') : null;
    const plan = body.field('click_plan') ? body.child('click_plan') : null;
    const up = body.field('uploaded') ? body.child('uploaded') : null;
    const help = body.field('helped') ? body.child('helped') : null;
    const here = body.field('here') ? body.child('here') : null;
    return new BrowseJob(
      new BrowseSite(
        site.text('id'),
        site.number('version'),
        site.text('name'),
        site.text('start_url'),
        site.texts('origins').filter((o) => BrowseJob.ORIGIN.test(o)),
      ),
      body.flag('login_needed'),
      held === null
        ? null
        : new HeldPage(held.text('click_id'), held.text('page_url'), held.text('tab_id')),
      SiteBuildPlan.from(body),
      plan === null
        ? null
        : new ClickPlan(plan.text('id'), plan.text('summary'), plan.number('left')),
      up === null
        ? null
        : new UploadedPage(
            up.text('page_url'),
            up.optionalText('tab_id') ?? '',
            up.text('field'),
            up.texts('files'),
          ),
      help === null
        ? null
        : new HelpedPage(
            help.text('page_url'),
            help.optionalText('tab_id') ?? '',
            help.text('reason'),
          ),
      here === null ? null : new HerePage(here.text('tab_id'), here.text('page_url')),
    );
  }
}

/** browser_click_next의 답: 이 러너가 누를 승인된 클릭 하나 */
export class ApprovedClick {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly taskId: string,
    readonly tabId: string,
    readonly pageUrl: string,
    readonly button: ButtonRef,
    readonly fingerprint: string,
    /** 누르기 직전에 화면에 있는지 다시 볼 글자 (누르기 전 내용 확인) */
    readonly checks: readonly string[],
    /** 승인 뒤 이 칸에 넣을 파일 이름 (파일 올리기, 2026-11-30). 클릭이면 null */
    readonly files: readonly string[] | null = null,
  ) {}

  static from(click: Json): ApprovedClick {
    return new ApprovedClick(
      click.text('id'),
      click.number('version'),
      click.text('task_id'),
      click.text('tab_id'),
      click.text('page_url'),
      new ButtonRef(click.text('role'), click.text('name'), click.number('nth')),
      click.text('fingerprint'),
      click.texts('checks'),
      click.field('files') ? click.list('files').map((f) => f.text('name')) : null,
    );
  }
}
