import type { AppCommands } from '../app-commands';
import type { AppMessage } from '../app-message';
import type { HubWalks } from './hub-walks';

/** 앱에서 누른 것. 지우기는 mapOff */
export type WalkPress =
  | { readonly do: 'start'; readonly url: string }
  | { readonly do: 'stop' }
  /** 알아본 메뉴 펼쳐 보기. null이면 닫기 */
  | { readonly do: 'see'; readonly site: string | null };

/** walk{do: start · stop · see, url?, site?}. 모양이 틀리면 버린다 */
export function pressWalk(got: AppMessage, commands: Pick<AppCommands, 'walk'>): void {
  const what = got.str('do');
  const url = got.str('url') ?? '';
  const site = got.str('site');
  if (what === 'start' && url.length <= 2000 && /^https?:$/.test(URL.parse(url)?.protocol ?? ''))
    commands.walk({ do: 'start', url });
  if (what === 'stop') commands.walk({ do: 'stop' });
  if (what === 'see' && (site ?? '').length <= 253)
    commands.walk({ do: 'see', site: site || null });
}

export function walkPress(walks: HubWalks, press: WalkPress): void {
  if (press.do === 'start') void walks.start(press.url);
  if (press.do === 'stop') walks.stop();
  if (press.do === 'see') walks.see(press.site);
}
