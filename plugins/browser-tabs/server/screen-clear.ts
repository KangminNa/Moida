import {
  type Actor,
  Conflict,
  Operation,
  Read,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { OPEN_CLICK } from './job';
import { clicks, sites } from './schema';
import { BrowserScreenGateway } from './screen.gateway';
import { ClearedView } from './views';

// 콘솔 › 브라우저 화면의 쿠키 · 캐시 지우기 (2026-11-29 "캐시랑 쿠키 날리는 것도 있으면 좋겠는데").
//   site: 지금 탭의 출처만 — 그 호스트로 가는 쿠키와 그 출처의 저장소 (사이트 세션 지우기와 같은 길, clearSite)
//   all: 모든 쿠키와 HTTP 캐시 — 모든 사이트에서 로그아웃된다
// 기다리는 클릭(붙잡음 · 승인됨 · 누르는 중)이 쓸 로그인이면 409 (사이트 세션 지우기와 같게): site는 그 호스트와 쿠키를
// 나누는 사이트의 클릭만, all은 모든 클릭. 사이트의 로그인 필요 표시는 바꾸지 않는다 (다음 일이 로그인 화면을 만나면 적힌다).
// 표를 쓰지 않아 트랜잭션 없이 돈다 (바깥 호출을 트랜잭션 안에서 기다리지 않는다).

type ClearInput = { scope: 'site' | 'all'; tab: string | null };

/** POST /api/p/browser-tabs/screen/clear { scope: "site" | "all", tab? }: 지운 쿠키 수 (관리자) */
export class ScreenClear extends Read<ClearInput> {
  readonly name = 'screenClear';
  readonly allow = Operation.OWNER;

  constructor(private readonly screen: BrowserScreenGateway) {
    super();
  }

  input(raw: unknown): ClearInput {
    return this.fields(raw, (f) => {
      const scope = f.text('scope', 10);
      if (scope !== 'site' && scope !== 'all') f.reject('scope', 'site · all 중 하나예요');
      const tab = f.optionalText('tab', 64);
      if (tab && !BrowserScreenGateway.TAB_ID.test(tab)) f.reject('tab', '맞지 않는 탭 id예요');
      if (scope === 'site' && !tab) f.reject('tab', '이 사이트만 지우려면 탭이 있어야 해요');
      return { scope: scope === 'site' ? 'site' : 'all', tab };
    });
  }

  async run(work: Work, actor: Actor, input: ClearInput): Promise<ClearedView> {
    const space = actor.requireSpace();
    if (input.scope === 'all') {
      if (await work.exists(clicks, { space_id: space, status: OPEN_CLICK }))
        throw new Conflict('기다리는 클릭이 있어요. 승인 요청을 먼저 닫아 주세요');
      return new ClearedView(await this.screen.clearAll());
    }
    const origin = ScreenClear.originOf(await this.screen.tabUrl(input.tab ?? ''));
    const held = await work.rows(clicks, { space_id: space, status: OPEN_CLICK });
    const siteIds = [...new Set(held.map((c) => c.site_id))];
    const used = siteIds.length > 0 ? await work.rows(sites, { id: siteIds }) : [];
    const host = new URL(origin).hostname;
    if (used.some((s) => s.origins.some((o) => ScreenClear.shares(o, host))))
      throw new Conflict('이 사이트에서 기다리는 클릭이 있어요. 승인 요청을 먼저 닫아 주세요');
    return new ClearedView(await this.screen.clearSite([origin]));
  }

  /** 탭 주소의 출처. http(s)가 아니면(빈 탭 · 설정 화면) 지울 사이트가 없다 */
  static originOf(url: string): string {
    const parsed = URL.canParse(url) ? new URL(url) : null;
    if (!parsed || !/^https?:$/.test(parsed.protocol))
      throw new RuleViolation('이 탭에는 지울 사이트가 없어요 (http · https 주소에서만)');
    return parsed.origin;
  }

  /**
   * 사이트의 출처(와일드카드 https://*.도메인 포함)가 이 호스트와 쿠키를 나누는가: 같은 호스트이거나 한쪽이 다른 쪽의 하위 도메인
   * (.example.com 쿠키는 a.example.com에도 간다)
   */
  static shares(origin: string, host: string): boolean {
    const other = origin.replace(/^https?:\/\/(\*\.)?/, '').replace(/:\d+$/, '');
    return BrowserScreenGateway.sentTo(other, host) || BrowserScreenGateway.sentTo(host, other);
  }
}
