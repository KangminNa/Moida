import {
  type Actor,
  Command,
  Operation,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { OriginRule } from './origin-rule';
import { BrowserScreenGateway } from './screen.gateway';
import { siteForPage, siteMatching } from './sites';
import type { SiteRow } from './tables';

// "이 화면에서 해 줘" (B3, docs/브라우저.md 11장): 브라우저 창에서 대화에 칩을 붙여 보내기 전에 웹이 부른다.
// 지금 탭의 주소로 사이트를 찾고, 없으면 만든다 (사용자 결정 2026-12-05: 보내는 순간 바로, 허용 출처는 그 출처 하나).
// 사람이 보내기를 누른 순간이라 AI가 사이트를 만드는 길은 아니다. 탭이 정말 그 주소인지는 일을 시작할 때 러너가 본다
// (탭이 사라졌거나 다른 출처로 갔으면 새 탭에서 한다). 표만 쓰고 바깥 호출은 없다

type ScreenSiteInput = { tab: string; url: string };

/** POST /api/p/browser-tabs/screen/site { tab, url }: 지금 탭의 사이트 (관리자) */
export class ScreenSite extends Command<ScreenSiteInput> {
  readonly name = 'screenSite';
  readonly allow = Operation.OWNER;

  input(raw: unknown): ScreenSiteInput {
    return this.fields(raw, (f) => {
      const tab = f.text('tab', 64);
      if (tab && !BrowserScreenGateway.TAB_ID.test(tab)) f.reject('tab', '맞지 않는 탭 id예요');
      const url = f.text('url', 2000);
      return { tab, url };
    });
  }

  async run(work: Work, actor: Actor, input: ScreenSiteInput): Promise<ScreenSiteView> {
    const parsed = URL.canParse(input.url) ? new URL(input.url) : null;
    if (!parsed || !/^https?:$/.test(parsed.protocol))
      throw new RuleViolation('이 화면은 맡길 수 없는 주소예요 (http · https 주소에서만)');
    const had = await siteMatching(work, actor, input.url);
    const site = had ?? (await siteForPage(work, actor, input.url));
    return new ScreenSiteView(site.id, site.name, parsed.origin, had === null);
  }
}

/**
 * 일이 이어 갈 탭 (browser_job의 here): 작업의 참조(payload.refs, 서버가 적은 값) 가운데 이 사이트를 가리키는 "이 화면" 한 줄.
 * 그 주소가 사이트의 허용 출처 안일 때만 준다 (사이트를 고친 뒤 출처가 빠졌으면 새 탭에서). 탭이 지금도 그 출처인지는 러너가 본다
 */
export function screenHereOf(
  payload: unknown,
  site: Readonly<SiteRow> | null,
): { tab: string; url: string } | null {
  if (!site) return null;
  const refs = (payload as { refs?: unknown } | null)?.refs;
  if (!Array.isArray(refs)) return null;
  for (const ref of refs as Record<string, unknown>[]) {
    if (ref?.kind !== 'screen' || ref.id !== site.id) continue;
    const { tab, url } = ref;
    if (typeof tab !== 'string' || !BrowserScreenGateway.TAB_ID.test(tab)) continue;
    if (typeof url !== 'string' || !OriginRule.allows(site.origins, url)) continue;
    return { tab, url };
  }
  return null;
}

export class ScreenSiteView {
  constructor(
    private readonly siteId: string,
    private readonly name: string,
    private readonly origin: string,
    private readonly created: boolean,
  ) {}

  toJSON() {
    return { siteId: this.siteId, name: this.name, origin: this.origin, created: this.created };
  }
}
