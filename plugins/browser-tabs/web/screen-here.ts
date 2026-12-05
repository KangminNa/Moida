import type { Call, ScreenSite } from './browser-types';
import type { Tab } from './screen-feed';

// 이 화면에서 해 줘 (B3, 2026-12-05, docs/브라우저.md 11장): 관리자가 보던 탭을 대화의 참조 하나로.
// 보낼 때 서버가 그 탭의 주소로 사이트를 찾거나(처음 보는 출처면 그 출처 하나로 만든다) 알려 주고,
// 참조는 { kind: screen, siteId, tab, url }. 대표가 browse로 맡기면 그 사이트 일이 되고 러너가 그 탭에서 이어 한다

/** http · https 탭만 맡길 수 있다 (새 탭 · 설정 화면은 아니다) */
export function screenable(tab: Tab | null): tab is Tab {
  return tab !== null && /^https?:\/\//i.test(tab.url);
}

/** 칩에 보일 이름: 탭 제목, 없으면 호스트 */
export function screenLabel(tab: Tab): string {
  if (tab.title) return tab.title;
  try {
    return new URL(tab.url).host;
  } catch {
    return tab.url;
  }
}

/** 탭 → 대화의 참조. 실패면 까닭 */
export async function screenRef(
  call: Call,
  tab: Tab,
): Promise<
  | { ok: true; ref: { kind: 'screen'; siteId: string; tab: string; url: string } }
  | { ok: false; message: string }
> {
  const reply = await call('POST', 'screen/site', { tab: tab.id, url: tab.url });
  if (!reply.ok) return reply;
  const site = reply.data as ScreenSite;
  return { ok: true, ref: { kind: 'screen', siteId: site.siteId, tab: tab.id, url: tab.url } };
}
