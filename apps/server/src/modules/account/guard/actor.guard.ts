import { type CanActivate, type ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  type Actor,
  AgentActor,
  Cookies,
  CROSS_SITE_ENTRY,
  Forbidden,
  type HttpRequest,
  RoomKeys,
  SecretBox,
  ServiceKeys,
  SystemActor,
} from '../../platform';
import { DeviceQuery } from '../device/device.query';
import { DeviceService } from '../device/device.service';
import { MemberQuery } from '../member/member.query';
import { MemberService } from '../member/member.service';
import { MemberSession } from '../member/member-session';
import { WebSession } from '../owner/owner';
import { OwnerQuery } from '../owner/owner.query';
import { OwnerService } from '../owner/owner.service';
import { SpaceQuery } from '../space/space.query';

// 모든 요청에서 요청자를 정한다: 바깥 연결의 키 → 바깥 서비스(/api/ext/에서만, 2026-12-07),
// 작업 토큰 → 에이전트, 작업장 AI 토큰 → 회원의 AI(W3d), 그 밖의 Bearer 토큰 → 기기 (모두 /mcp에서만),
// 로그인 쿠키 → 주인, 기본 도메인에서 주인 로그인이 없으면 회원 쿠키 → 회원(권한 없음, 작업장 W1a), 없으면 방문자.
// 회원 쿠키의 쓰기 출처는 회원이 쓰는 컨트롤러의 platform SameSiteGuard가 본다 (회원은 권한이 없어 그 밖의 쓰기는 Service가 막는다).
// AI의 입구는 /mcp 하나다: Bearer 토큰은 REST(/api)에서 요청자가 되지 않아 방문자와 같다.
// REST의 관리 일에 권한 확인이 하나 빠져도 AI 토큰은 닿지 않게 구조로 막는다 (2026-11-06).
// 누구인지 정하는 것 말고 막는 일은 둘이다: 로그인 쿠키로 오는 쓰기 요청의 출처 확인, 그리고
// 다른 사이트의 링크로 연 GET(Sec-Fetch-Site: cross-site)은 쿠키를 보지 않고 방문자로 둔다 (GET 정리 G1, 2026-12-06:
// SameSite=Lax 쿠키는 맨 위 이동에 실려, 링크 하나로 로그인한 사람의 이름으로 읽기 · 기록 · 횟수 쓰기가 일어나지 않게).
// 바깥 사이트가 보내 주는 로그인 흐름(OAuth · OIDC 승인과 돌아오는 곳)만 platform `@CrossSiteEntry()`로 예외다.
// 그 밖의 권한은 Service 첫 줄에서 확인한다 (/mcp는 기기나 살아 있는 작업이 아니면 401).
// 알아본 로그인 · 기기는 마지막 접근을 남긴다 (보안 화면, Service가 5분에 한 번만 적는다).
// 마지막 접근을 적지 못해도 요청은 막지 않는다 (서버 로그에 남긴다).
@Injectable()
export class ActorGuard implements CanActivate {
  private static readonly READS = new Set(['GET', 'HEAD', 'OPTIONS']);
  private static readonly MCP = '/mcp';
  private readonly logger = new Logger('마지막 접근');

  constructor(
    private readonly owners: OwnerQuery,
    private readonly devices: DeviceQuery,
    private readonly ownerSessions: OwnerService,
    private readonly deviceAccess: DeviceService,
    private readonly spaces: SpaceQuery,
    private readonly box: SecretBox,
    private readonly members: MemberQuery,
    private readonly memberSessions: MemberService,
    private readonly roomKeys: RoomKeys,
    private readonly serviceKeys: ServiceKeys,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<HttpRequest & { path: string }>();
    const bearer = /^Bearer\s+(\S+)$/i.exec(String(request.headers.authorization ?? ''))?.[1];
    if (bearer) {
      // AI 토큰은 MCP 입구에서만 쓴다. 작업 토큰은 호출마다 작업을 확인하는 곳이 거기뿐이고,
      // 기기 토큰이 REST에서 write 권한으로 통하면 기기 권한 바꾸기처럼 주인의 일까지 닿는다
      // 바깥 연결의 키 (2026-12-07): /api/ext/ 아래의 요청 큐에서만, 그 키의 요청만
      if (ServiceKeys.isToken(bearer)) {
        // 요청 서명(2026-12-07)을 함께 본다: 키가 새도 서명 비밀 없이는 부르지 못하고, 본문이 바뀌면 맞지 않는다
        if (request.path.startsWith(ServiceKeys.PATH)) {
          const signature = request.headers[ServiceKeys.SIGNATURE];
          const proof = {
            signature: typeof signature === 'string' ? signature : null,
            method: request.method.toUpperCase(),
            path: request.originalUrl ?? request.path,
            body: request.rawBody ?? '',
          };
          request.actor = (await this.serviceKeys.actorFor(bearer, proof, new Date())) ?? undefined;
        }
        return true;
      }
      if (request.path !== ActorGuard.MCP) return true;
      if (AgentActor.isToken(bearer)) {
        request.actor = AgentActor.open(this.box, bearer) ?? undefined;
        return true;
      }
      if (RoomKeys.isToken(bearer)) {
        // 작업장 회원의 AI (W3d): 그 작업 하나, 작업장 도구 셋만 (토큰은 workshop이 안다)
        request.actor = (await this.roomKeys.actorFor(bearer, new Date())) ?? undefined;
        return true;
      }
      const device = await this.devices.actorFor(bearer);
      request.actor = device ?? undefined;
      if (device?.id)
        await this.note(this.deviceAccess.seen(device.id, request.ip ?? '', new Date()));
      return true;
    }
    if (
      !ActorGuard.READS.has(request.method.toUpperCase()) &&
      Cookies.read(request, WebSession.COOKIE)
    )
      await this.assertSameSite(request);
    if (ActorGuard.crossSiteRead(request) && !this.entry(context)) return true;
    await this.fromCookies(request);
    return true;
  }

  /** 다른 사이트에서 온 읽기 요청 (링크 · 그림 · 리다이렉트로 연 것). 주소창에 직접 친 것은 none */
  private static crossSiteRead(request: HttpRequest): boolean {
    return (
      ActorGuard.READS.has(request.method.toUpperCase()) &&
      String(request.headers['sec-fetch-site'] ?? '') === 'cross-site'
    );
  }

  /** 바깥 사이트가 보내 주는 로그인 흐름의 입구인가 (platform `@CrossSiteEntry()`) */
  private entry(context: ExecutionContext): boolean {
    return (
      this.reflector.getAllAndOverride<boolean>(CROSS_SITE_ENTRY, [
        context.getHandler(),
        context.getClass(),
      ]) === true
    );
  }

  /**
   * 웹소켓 업그레이드 (같이 쓰기 /api/collab, 작업장 W2a): Nest를 지나지 않아 여기서 쿠키로 요청자를 정한다.
   * 연결은 쓰기와 같아 출처를 늘 본다 (다른 사이트의 화면이 쿠키로 붙지 못하게). 기본 도메인의 공간은 부르는 쪽이 적는다
   */
  async upgradeActor(request: HttpRequest): Promise<Actor | null> {
    if (!Cookies.read(request, WebSession.COOKIE) && !Cookies.read(request, MemberSession.COOKIE))
      return null;
    if (typeof request.headers.origin !== 'string')
      throw new Forbidden('origin', '이 블로그에서 연 화면에서만 붙을 수 있어요');
    await this.assertSameSite(request);
    await this.fromCookies(request);
    return (request.actor as Actor | undefined) ?? null;
  }

  /** 로그인 쿠키 → 주인, 없으면 회원 쿠키 → 회원 */
  private async fromCookies(request: HttpRequest): Promise<void> {
    const token = Cookies.read(request, WebSession.COOKIE);
    if (token) {
      const owner = await this.owners.actorFor(token);
      request.actor = owner ?? undefined;
      if (owner) {
        await this.note(this.ownerSessions.seen(token, request.ip ?? '', new Date()));
        return;
      }
    }
    await this.member(request);
  }

  /** 기본 도메인의 회원 쿠키 → 회원. 다른 공간 · 끝난 로그인이면 방문자 그대로 */
  private async member(request: HttpRequest): Promise<void> {
    const token = Cookies.read(request, MemberSession.COOKIE);
    if (!token || !request.siteSpaceId) return;
    const member = await this.members.actorFor(token, request.siteSpaceId);
    if (!member) return;
    request.actor = member;
    await this.note(this.memberSessions.seen(token));
  }

  /** 마지막 접근 적기를 기다린다. 실패해도 요청은 그대로 */
  private async note(work: Promise<void>): Promise<void> {
    await work.catch((error: unknown) =>
      this.logger.error(`마지막 접근을 적지 못했어요: ${String(error)}`),
    );
  }

  /**
   * 다른 사이트가 주인의 로그인 쿠키로 몰래 보내는 쓰기 요청을 막는다.
   *   Sec-Fetch-Site가 cross-site면 막는다 (요즘 브라우저는 늘 붙인다).
   *   Origin이 있으면 사이트 주소(정하기 전이면 이 요청이 온 주소)와 같아야 한다.
   *   다만 Sec-Fetch-Site가 same-origin이고 Origin이 이 요청이 온 주소면 통과한다 (새 주소로 옮기는 중인 콘솔).
   *   Origin이 없으면 브라우저가 보낸 요청이 아니다 (브라우저는 다른 출처로 쓰기를 보낼 때 늘 Origin을 붙인다).
   */
  private async assertSameSite(request: HttpRequest): Promise<void> {
    const fetchSite = String(request.headers['sec-fetch-site'] ?? '');
    const origin = request.headers.origin;
    if (fetchSite !== 'cross-site' && typeof origin !== 'string') return;
    const { siteUrl } = await this.spaces.info(new SystemActor());
    const self = ActorGuard.selfOrigins(request);
    // 브라우저가 같은 출처라고 밝힌 요청(이 주소에서 연 화면이 이 주소로 보냄)은 사이트 주소와 달라도 된다 (2026-11-26):
    // 사이트 주소를 새 도메인으로 옮길 때 새 주소에서 연 콘솔이 사이트 주소조차 바꾸지 못하던 막힘을 푼다.
    // 다른 사이트는 same-origin을 만들 수 없고, 앱 화면은 격리(출처 없음)되거나 앱 도메인(위에서 방문자)이라 여기 오지 않는다
    if (fetchSite === 'same-origin' && typeof origin === 'string' && self.includes(origin)) return;
    const expected = siteUrl ? [new URL(siteUrl).origin] : self;
    if (fetchSite !== 'cross-site' && typeof origin === 'string' && expected.includes(origin))
      return;
    throw new Forbidden(
      'origin',
      siteUrl
        ? `사이트 주소(${siteUrl})로 연 화면에서만 바꿀 수 있어요`
        : '이 블로그에서 연 화면에서만 바꿀 수 있어요',
    );
  }

  /**
   * 사이트 주소를 정하기 전(설치 중)에 쓰는 "이 요청이 온 주소". 앞의 프록시(웹 서버 포함)가 넘긴 원래 주소도 본다.
   * 다른 사이트의 화면은 이 머리글들을 붙여 보낼 수 없다 (브라우저가 미리 묻기(preflight)에서 막는다).
   */
  private static selfOrigins(request: HttpRequest): string[] {
    const first = (value: unknown) =>
      String(value ?? '')
        .split(',')[0]
        ?.trim() ?? '';
    const proto = first(request.headers['x-forwarded-proto']) || request.protocol;
    return [first(request.headers['x-forwarded-host']), first(request.headers.host)]
      .filter(Boolean)
      .map((host) => `${proto}://${host}`);
  }
}
