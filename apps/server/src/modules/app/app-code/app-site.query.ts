import type { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Database, HostGate, NotFound, SecretBox } from '../../platform';
import { App } from '../app/app';
import { apps } from '../app.schema';
import type { AppRow } from '../app.tables';
import { PageFiles } from '../page/page-files';
import { type AppFileInput, AppScreenInput } from './app-code.input';
import { AppCodeQuery } from './app-code.query';
import { AppCodeBundle } from './app-code-bundle';
import type { AppCodeFiles } from './app-code-files';
import { AppScreenQuery } from './app-screen.query';
import { AppScreenRedirectView, AppScreenStaticView } from './app-screen.view';
import { AppTicket } from './app-ticket';

/** 앱 코드의 파일 하나 (웹의 /<앱>/files/<이름>) */
export class AppFileAnswer {
  constructor(
    readonly stream: Readable,
    readonly type: string,
    readonly size: number,
    readonly cacheControl: string,
  ) {}
}

// 방문자가 보는 앱 화면 (스토어 1-6 · 9.13, docs/스토어.md 9.4 · 9.5). 웹의 /<앱>/… 이 화면 하나에 필요한 것(그 주소의 파일 · 바깥 주소 · 데이터)을,
// /<앱>/files/<이름>이 파일 하나를 여기서 받는다. 앱은 모두 정적 앱이다 (템플릿 앱은 2026-11-28에 없앴다). 데이터 블록 · 격리 머리글은 웹이 붙인다.
// 볼 수 있는 앱 = 공개 앱 (방문자 · 관리자 모두 같은 화면), 또는 미리 보기 토큰의 그 앱 하나 (비공개여도 공개된 것처럼).
// 없는 앱 · 비공개 앱 · 틀린 토큰은 모두 같은 404다: 앱이 있다는 사실도 드러나지 않는다 (원칙 5).
// 앱마다 도메인 (스토어 3-0): 웹이 방문자가 연 호스트(host)를 함께 넘긴다. 그 앱의 도메인이면 도메인의 뿌리가 앱 주소이고
// 기본 도메인에 있는 것은 사이트 주소로 적는다 (AppScreenDataView). 다른 호스트(기본 도메인)인데 연결을 확인한 도메인이 있으면
// 그 도메인의 같은 경로로 보낸다 (308). 미리 보기 토큰은 보내지 않는다 (토큰은 기본 도메인의 관리자 화면에서 연다).
@Injectable()
export class AppSiteQuery extends BaseQuery {
  private static readonly MISSING = '없는 앱이에요';
  /** 파일 이름처럼 생긴 마디 (확장자) */
  private static readonly EXTENSION = /\.[A-Za-z0-9]{1,8}$/;

  constructor(
    db: Database,
    private readonly box: SecretBox,
    private readonly code: AppCodeQuery,
    private readonly screens: AppScreenQuery,
    private readonly gate: HostGate,
  ) {
    super(db);
  }

  /**
   * 화면 하나. 관리자가 토큰 없이 비공개 앱에 오면 토큰 주소로 보낸다 (격리된 화면에는 쿠키가 실리지 않는다).
   * 다른 공개 앱에 든 글이면 그 앱의 글 주소로 보낸다
   */
  async screen(
    actor: Actor,
    req: AppScreenInput,
    now: Date,
  ): Promise<AppScreenRedirectView | AppScreenStaticView> {
    const found = await this.visible(actor, req.slug, req.ticket, now);
    if (found instanceof AppScreenRedirectView) {
      const rest = req.path.map(encodeURIComponent).join('/');
      return new AppScreenRedirectView(rest === '' ? found.url : `${found.url}/${rest}`);
    }
    const { app, ticket } = found;
    const own = req.host !== null && req.host === app.domain;
    // 공통 앱 도메인 (2026-11-27): 콘솔과 다른 출처라 격리를 풀고, 앱은 경로의 첫 칸(/<앱>)에 있다
    const shared = req.host !== null && req.host === this.gate.appsHost();
    if (ticket === null && !own && req.host !== null && app.domain && app.domain_checked_at)
      return AppSiteQuery.toDomain(app.domain, req);
    const root = own ? '' : `/${app.slug}`;
    const base = ticket === null ? root : `${root}/${AppTicket.MARK}${req.ticket}`;
    const site = own ? ((await this.gate.siteOrigin()) ?? '') : null;
    const code = await this.code.filesOf(actor, app, ticket?.seq ?? null);
    const manifest = await this.code.manifestOf(actor, code);
    // 격리를 풀어도 되는 화면: 연결을 확인한 자기 도메인이나 공통 앱 도메인으로 연 공개 화면만 (미리 보기 · 기본 도메인은 격리, 스토어 12.2)
    const access = {
      open: ticket === null && ((own && app.domain_checked_at !== null) || shared),
      permissions: manifest.permissions,
      // 관리자가 연 화면(쿠키가 실리는 기본 도메인 · 미리 보기)에는 콘솔로 돌아가는 길을 준다 (2026-11-25 사용자 요청)
      console:
        actor.kind === 'owner' && actor.spaceId === app.space_id ? `/admin/store/${app.id}` : null,
    };
    // 주소는 묶음의 파일이다 (스토어 9.13). 데이터는 그 주소의 것 (앱 JS가 읽는다, 스토어 14 A3:
    // 앱 안의 화면 이름이면 screen이 view, 커뮤니티 글이면 topic, 그 밖은 missing이고 앱 JS가 그린다)
    const file = AppSiteQuery.staticFile(code, req.path);
    const text =
      file !== null && AppCodeBundle.isHtml(file)
        ? await this.code.textOf(actor, code, file, AppCodeBundle.HTML_BYTES_MAX)
        : null;
    if (text === null)
      return new AppScreenStaticView(code.seq, file, null, manifest.hosts, null, access);
    const data = await this.screens.screen(actor, app, base, site, req.path);
    return new AppScreenStaticView(code.seq, file, text, manifest.hosts, data, access);
  }

  /**
   * 정적 앱에서 이 주소가 가리키는 파일: 그 이름의 파일, 폴더면 그 안의 index.html, 둘 다 아니고 마지막 마디에 확장자가 없으면
   * 첫 화면(index.html: 앱 안의 화면 전환을 앱 JS가 맡는다). 확장자가 있는 없는 파일은 null (404)
   */
  private static staticFile(code: AppCodeFiles, path: readonly string[]): string | null {
    const named = path.join('/');
    if (named === '') return PageFiles.ENTRY;
    if (AppCodeBundle.isPrivate(named)) return null;
    if (code.files.find(named)) return named;
    const index = `${named}/${PageFiles.ENTRY}`;
    if (code.files.find(index)) return index;
    return AppSiteQuery.EXTENSION.test(path.at(-1) ?? '') ? null : PageFiles.ENTRY;
  }

  /** 연결을 확인한 도메인의 같은 경로 (· 다음 쪽 커서) */
  private static toDomain(domain: string, req: AppScreenInput): AppScreenRedirectView {
    const rest = req.path.map(encodeURIComponent).join('/');
    const more = req.cursor === null ? '' : `?cursor=${encodeURIComponent(req.cursor)}`;
    return new AppScreenRedirectView(`https://${domain}/${rest}${more}`, true);
  }

  /** 파일 하나 (HTML은 내보내지 않는다: 데이터 블록 · <base>를 넣는 화면으로만 나간다) */
  async file(actor: Actor, req: AppFileInput, now: Date): Promise<AppFileAnswer> {
    const found = await this.visible(actor, req.slug, req.ticket, now);
    if (found instanceof AppScreenRedirectView || req.isHtml || AppCodeBundle.isPrivate(req.name))
      throw new NotFound('없는 파일이에요');
    const { app, ticket } = found;
    const code = await this.code.filesOf(actor, app, ticket?.seq ?? null);
    const file = code.files.find(req.name);
    if (!file) throw new NotFound('없는 파일이에요');
    return new AppFileAnswer(
      await this.code.open(actor, code, req.name),
      PageFiles.typeOf(req.name),
      file.sizeBytes,
      // 보이는 버전이 바뀌면 곧 반영되게 짧게. 미리 보기는 어디에도 남기지 않는다
      ticket === null ? 'public, max-age=60' : 'private, no-store',
    );
  }

  /**
   * 미리 보기 토큰 → 앱 id (platform Lookups 'app-ticket', S5 남은 일): community가 미리 보기 주소의 앱 표 줄 읽기(/<앱>/~<토큰>/_/rows)에서
   * 그 토큰의 앱을 묻는다. 틀리거나 끝난 토큰 · 없는 앱은 빠진다. 누가 묻든 같다 (토큰이 곧 허락이다)
   */
  async ticketApps(_actor: Actor, tokens: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const now = new Date();
    const out = new Map<string, string>();
    for (const token of tokens) {
      const ticket = AppSiteQuery.openTicket(this.box, token, now);
      if (!ticket) continue;
      const [app] = await this.rows(apps, { id: ticket.appId });
      if (app && (ticket.seq === null || ticket.seq <= app.code_versions)) out.set(token, app.id);
    }
    return out;
  }

  private static openTicket(box: SecretBox, token: string, now: Date): AppTicket | null {
    try {
      return AppTicket.open(box, AppScreenInput.ticketOf(token) ?? '', now);
    } catch {
      return null;
    }
  }

  /** 볼 수 있는 앱과 토큰. 관리자가 토큰 없이 연 비공개 앱은 토큰 주소로 보낸다 */
  private async visible(
    actor: Actor,
    slug: string,
    token: string | null,
    now: Date,
  ): Promise<{ app: AppRow; ticket: AppTicket | null } | AppScreenRedirectView> {
    const ticket = token === null ? null : AppTicket.open(this.box, token, now);
    // 방문자는 공간을 모른다: MVP는 공간 하나라 주소로만 찾는다 (blog 규칙)
    const [app] = await this.rows(apps, ticket === null ? { slug } : { slug, id: ticket.appId });
    if (!app) throw new NotFound(AppSiteQuery.MISSING);
    if (ticket !== null) {
      if (ticket.seq !== null && ticket.seq > app.code_versions)
        throw new NotFound(AppSiteQuery.MISSING);
      return { app, ticket };
    }
    if (app.visibility === App.PUBLIC) return { app, ticket: null };
    if (actor.kind !== 'owner' || actor.spaceId !== app.space_id)
      throw new NotFound(AppSiteQuery.MISSING);
    const sealed = new AppTicket(app.id).seal(this.box, now);
    return new AppScreenRedirectView(`/${app.slug}/${AppTicket.MARK}${sealed}`);
  }
}
