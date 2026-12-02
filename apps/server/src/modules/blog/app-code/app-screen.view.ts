import type { AppRow, PageRow } from '../blog.tables';

// 앱 화면 하나의 데이터 (스토어 1-6, 데이터 약속 moida: 2, docs/스토어.md 9.3). 웹이 앱의 HTML에
// 같은 값을 <script id="moida-data">로 싣는다. 약속은 이름을 더하기만 한다 (빼거나 바꾸면 번호를 올린다).
// moida: 2 (2026-12-02, Moida 2 S5c 블로그 → 앱): 글 · 메뉴 · 호(posts · post · menus · menu · issues · issue · more)를 뺐다.
// 글은 앱 표의 줄이라 앱 JS가 moida.from(표)로 읽는다.
// 방문자 데이터만 담는다: 누가 보든(관리자 · 미리 보기 토큰도) 같은 모양이고, 보이는지는 Query가 앱을 정할 때 이미 걸렀다.
// 웹이 더하는 것: 사이트 이름(site.name).
// 앱 도메인으로 연 화면(스토어 3-0)은 그 앱의 주소가 도메인의 뿌리(/)이고, 기본 도메인에 있는 것(사이트 첫 화면 · 로그인 · 그래프 ·
// 페이지 · 다른 앱)은 기본 도메인의 전체 주소로 적는다. 연결을 확인한 도메인이 있는 다른 앱은 어디서든 그 도메인으로 적는다.

const enc = encodeURIComponent;

function iconOf(r: Readonly<AppRow>): string | null {
  return r.icon_blob_hash
    ? `/api/apps/by-slug/${r.slug}/icon?v=${r.icon_blob_hash.slice(0, 12)}`
    : null;
}

export class AppScreenDataView {
  /** 보이는 버전의 선언서에 RSS(feed)를 낸 표가 있는가 */
  static feeds(app: Readonly<AppRow>): boolean {
    const tables = (app.code_manifest as { tables?: Record<string, { feed?: unknown }> } | null)
      ?.tables;
    return Object.values(tables ?? {}).some((t) => t.feed !== undefined && t.feed !== null);
  }

  /**
   * 앱 하나의 바깥 주소 (끝에 / 없이): 연결을 확인한 도메인이면 https://<도메인>, 아니면 기본 도메인의 /<slug>.
   * site: 기본 도메인의 출처 (기본 도메인에서 그리면 "")
   */
  static homeOf(r: Readonly<AppRow>, site: string): string {
    return r.domain && r.domain_checked_at ? `https://${r.domain}` : `${site}/${r.slug}`;
  }

  private pages: readonly Pick<PageRow, 'name' | 'title' | 'updated_at'>[] = [];
  private view: string | null = null;

  constructor(
    /** home · topic · view · missing (AppScreenQuery가 정한다) */
    readonly screen: string,
    private readonly app: Readonly<AppRow>,
    /** 이 화면의 앱 주소 앞부분 (/<앱> 또는 미리 보기 /<앱>/~<토큰>, 앱 도메인이면 "" 또는 /~<토큰>). 끝에 / 없이 */
    private readonly base: string,
    /** 공개 앱 (순서대로) */
    private readonly apps: readonly AppRow[],
    /** 그래프 링크를 보이는가 */
    private readonly graph: boolean,
    /**
     * 앱 도메인으로 연 화면이면 기본 도메인의 출처 (https://<사이트>, 사이트 주소를 정하기 전이면 ""),
     * 기본 도메인으로 연 화면이면 null (스토어 3-0)
     */
    private readonly site: string | null = null,
  ) {}

  withPages(rows: readonly Pick<PageRow, 'name' | 'title' | 'updated_at'>[]): this {
    this.pages = rows;
    return this;
  }

  /** 앱 안의 다른 화면 이름 (/<앱>/<이름>, 앱 JS가 그린다) */
  withView(name: string): this {
    this.view = name;
    return this;
  }

  toJSON() {
    const app = this.app;
    const apps = this.apps.map((r) => ({
      name: r.name,
      url: this.appUrl(r),
      iconUrl: iconOf(r),
      current: r.id === app.id,
    }));
    return {
      moida: 2,
      screen: this.screen,
      isHome: this.screen === 'home',
      isTopic: this.screen === 'topic',
      isView: this.screen === 'view',
      view: this.view,
      title: app.name,
      base: this.home(),
      files: `${this.base}/files`,
      site: {
        home: `${this.origin()}/`,
        /** 스토어 첫 화면 (2026-11-26): 첫 화면이 앱 하나로 고정돼도 늘 앱 목록. "모든 앱" 링크가 쓴다 */
        store: `${this.origin()}/store`,
        loginUrl: `${this.origin()}/login`,
        graphUrl: this.graph ? `${this.origin()}/graph` : null,
      },
      app: {
        name: app.name,
        description: app.description,
        kind: app.kind,
        url: this.appUrl(app),
        iconUrl: iconOf(app),
        /** RSS를 내는 앱만: 선언서의 표에 feed가 있다 (Moida 2 S5b) */
        rssUrl: AppScreenDataView.feeds(app) ? `${this.feedBase()}/rss.xml` : null,
        /** 회원을 받는 앱인가 (선언서의 members): 앱 JS가 로그인 칸을 그릴지 정한다 */
        members: (app.code_manifest as { members?: boolean } | null)?.members === true,
        /** 회원 글 · 댓글을 받는 앱인가 (선언서의 community, 2026-11-28): 앱 JS가 커뮤니티 글을 그릴지 정한다 */
        community: (app.code_manifest as { community?: boolean } | null)?.community === true,
      },
      apps,
      others: apps.filter((a) => !a.current),
      pages: this.pages.map((p) => ({
        title: p.title,
        url: `${this.origin()}/pages/${enc(p.name)}/`,
        date: p.updated_at.toISOString(),
      })),
    };
  }

  /** 이 앱의 첫 화면 (앱 도메인의 뿌리면 /) */
  private home(): string {
    return this.base || '/';
  }

  /** 앱 목록의 주소: 이 앱은 이 화면의 앱 주소, 다른 앱은 그 앱의 바깥 주소 */
  private appUrl(r: Readonly<AppRow>): string {
    if (r.id === this.app.id) return this.home();
    const home = AppScreenDataView.homeOf(r, this.origin());
    return r.domain && r.domain_checked_at ? `${home}/` : home;
  }

  /** 기본 도메인에 있는 것의 앞부분: 기본 도메인으로 연 화면이면 "" (같은 출처) */
  private origin(): string {
    return this.site ?? '';
  }

  /** RSS의 앞부분: 미리 보기 토큰 없이 (RSS는 공개 앱만, 웹이 그린다). 앱 도메인이면 그 뿌리 */
  private feedBase(): string {
    return this.site === null ? `/${this.app.slug}` : '';
  }
}

/**
 * 화면을 어떻게 여는가 (스토어 12.2). open: 그 앱의 확인한 도메인으로 연 공개 화면이라 격리(sandbox)를 풀어도 된다
 * (콘솔과 다른 출처다). 기본 도메인의 /<앱>과 미리 보기는 거짓. permissions: 선언서가 바라는 브라우저 권한 (open일 때만 열린다)
 */
export interface AppScreenAccess {
  open: boolean;
  permissions: readonly string[];
  /** 관리자가 연 화면이면 콘솔의 이 앱 관리 주소 (웹이 화면에 "콘솔로" 링크를 붙인다), 방문자면 null */
  console: string | null;
}

/**
 * 앱 화면 (스토어 9.13, 앱은 모두 정적 앱): 묶음의 파일을 그대로 내보낸다.
 * file은 이 주소가 가리키는 파일 (없는 주소 중 확장자가 없는 것은 index.html: 앱 안의 화면 전환), 없는 파일이면 null(404).
 * HTML이면 글(text)을 함께 준다: 웹이 주소 기준(<base>)과 데이터 블록을 넣어 격리 머리글과 함께 보낸다.
 * 그 밖의 파일은 웹이 파일 주소(files/<경로>)에서 받아 넘긴다
 */
export class AppScreenStaticView {
  constructor(
    private readonly seq: number,
    private readonly file: string | null,
    private readonly text: string | null,
    private readonly hosts: readonly string[],
    /** HTML로 나가는 화면에만 싣는다 (그 밖의 파일은 웹이 파일 주소에서 받아 넘길 뿐이다) */
    private readonly data: AppScreenDataView | null,
    private readonly access: AppScreenAccess,
  ) {}

  toJSON() {
    return {
      status: this.file === null ? 404 : 200,
      seq: this.seq,
      static: { file: this.file, text: this.text },
      hosts: [...this.hosts],
      open: this.access.open,
      permissions: [...this.access.permissions],
      console: this.access.console,
      data: this.data === null ? null : this.data.toJSON(),
      redirect: null,
    };
  }
}

/**
 * 다른 주소로 보내기: 관리자가 토큰 없이 연 비공개 앱(토큰 주소),
 * 연결을 확인한 도메인이 있는 앱을 기본 도메인으로 연 화면(그 도메인으로, permanent: 스토어 3-0)
 */
export class AppScreenRedirectView {
  constructor(
    readonly url: string,
    /** 늘 그 주소로 가는가 (웹이 308로 보낸다). 아니면 307 */
    private readonly permanent = false,
  ) {}

  toJSON() {
    return { redirect: this.url, permanent: this.permanent };
  }
}
