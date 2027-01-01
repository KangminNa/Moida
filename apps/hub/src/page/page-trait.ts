import type { SnapNodes } from './snap-nodes';

// 누를 것이 어디에 있고 어디로 가는가 (docs/허브.md 8n-9장). 메뉴를 미리 알아볼 때만 본다

export interface PageTrait {
  readonly role: string;
  /** 링크의 주소. 링크가 아니면 '' */
  readonly href: string;
  /** 눌러 파일을 받는 링크 */
  readonly download: boolean;
  /** 메뉴 자리(nav · aside · header)에 있다 */
  readonly menu: boolean;
  /** 펼치면 다른 것이 나온다 (aria-expanded · aria-haspopup) */
  readonly folds: boolean;
  /** 켜고 끄는 것 */
  readonly toggle: boolean;
}

const PLACES = new Set(['NAV', 'ASIDE', 'HEADER']);
const ROLES = new Set(['navigation', 'menu', 'menubar', 'tablist', 'tree']);
const TOGGLES = new Set([
  'checkbox',
  'radio',
  'switch',
  'menuitemcheckbox',
  'menuitemradio',
  'option',
]);

export function traitOf(n: SnapNodes, i: number): PageTrait {
  const role = n.attr(i, 'role').toLowerCase();
  const has = (key: string) => n.attrs(i).some(([k]) => k === key);
  const type = n.tag(i) === 'INPUT' ? n.attr(i, 'type').toLowerCase() : '';
  let menu = false;
  for (let at = n.parent(i); at >= 0 && !menu; at = n.parent(at))
    menu = PLACES.has(n.tag(at)) || ROLES.has(n.attr(at, 'role').toLowerCase());
  return {
    ...{ role, menu, href: n.attr(i, 'href'), download: has('download') },
    folds: has('aria-expanded') || has('aria-haspopup'),
    toggle:
      TOGGLES.has(role) ||
      ['checkbox', 'radio'].includes(type) ||
      has('aria-pressed') ||
      has('aria-checked'),
  };
}
