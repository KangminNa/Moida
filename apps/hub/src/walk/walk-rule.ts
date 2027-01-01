import { DeskPolicy } from '../desktop/desk-policy';
import { LIST_MAX, PageMap, type SpotAt } from '../page/page-map';
import type { PageItem } from '../page/page-shapes';
import type { PageSnap } from '../page/page-snap';
import type { PageTrait } from '../page/page-trait';

// 메뉴를 알아볼 때 무엇을 열고 무엇을 열지 않는가 (docs/허브.md 8n-9장). 모델에게 묻지 않고 이름과 자리로만 정한다.
// 여는 것은 메뉴 · 탭 · 링크와 "새 문서"처럼 화면을 여는 단추뿐이다. 모르는 단추는 누르지 않는다

/** 열지 않은 까닭. leave(나가기) · change(바꾸는 단추) · held(누르니 바꾸는 요청을 보내려 해 막음) */
export type ShutWhy = 'leave' | 'change' | 'held';

const LEAVE = /로그아웃|나가기|탈퇴|해지|로그인|\b(log|sign) ?(out|off|in)\b/i;
/** 이 말로 끝나면 메뉴의 이름("승인 내역")이 아니라 하는 일("전체 승인")이다 */
const DOES =
  /(저장|보관|처리|승인|반려|상신|회수|취소|확인|적용|변경|수정|편집|전환|동의|참여|참석|구독|팔로우|좋아요|읽음|숨기기|고정|담기|주문|구매|결제|출근|(?<!출)퇴근|체크인|시작|종료|중지|실행|켜기|끄기|발급|인쇄|다운로드|내려받기|내보내기|받기|복사|복제|이동|공유|초대|발송|전송|보내기|제출|요청|연동|연결|동기화|새로고침|선택|지우기|삭제|닫기)(하기)?$/;
/** 영어는 하는 일로 시작한다. 주소에 낱말로 들어 있어도 같다 */
const VERBS =
  'accept activate allow apply approve archive assign block book buy cancel change charge check checkin checkout clear clock clone close complete confirm connect copy deactivate decline delete deploy destroy disable disconnect dismiss download duplicate edit enable end execute export finish fix follow force generate hide import install invite issue join kill launch leave like lock mark merge move mute notify order pause pay pin print process promote publish purchase purge receive refresh refund regenerate reject release remind remove rename renew reopen replace request resend reset resolve restart restore resume retry return revoke rotate run save schedule send ship sign snooze star start stop submit subscribe suspend switch sync test toggle transfer trigger turn unblock unfollow unlock unpublish unsubscribe update upgrade upload validate verify void vote withdraw';
const DOES_EN = new RegExp(`^(${VERBS.split(' ').join('|')})\\b`, 'i');
/** 하는 일이 아니라 보는 곳의 이름: "승인 내역" · "삭제 이력" */
const PLACE =
  /(내역|현황|목록|이력|기록|조회|통계|관리|보관함|문서함|대기함|휴지통)$|\b(history|list|log|logs|status|overview|reports?)$/i;
/** 메뉴에 이 말만 있으면 하는 일이 아니라 갈래의 이름이다: 주문(주문 목록 · 배송) · 결제(청구서) */
const BRANCH =
  /^(주문|구매|결제|승인|발송|연동|연결|공유|보관|전환)$|^(orders?|approvals?|billing|import|export)$/i;
/** 화면을 여는 단추의 말 */
const OPENS =
  /^새 |새 ?\S+$|(추가|작성|쓰기|등록|만들기|신청|신청서|더 ?보기|열기|보기|메뉴|설정|상세)$|^(new|add|create|write|compose|more|view|open|show|menu|settings)\b/i;
/** 빈 화면에서는 쓰는 화면을 열고, 쓰는 화면에서는 저장하는 단추 */
const EITHER = /(추가|작성|쓰기|등록|만들기|신청)$|^(add|create|write)\b/i;
/** 주소에 든 바꾸는 말. 낱말 하나로 있을 때만. 화면의 이름으로도 흔한 것은 뺀다 */
const SCREENS = new Set(
  'book check edit end import leave order process release request return schedule sign test transfer upload'.split(
    ' ',
  ),
);
const URL_VERBS = new Set([
  ...VERBS.split(' ').filter((w) => !SCREENS.has(w)),
  ...'logout signout logoff del insert modify read set done attend claim redeem'.split(' '),
]);
/** 주소로 가지 않는 링크 */
const SCRIPTED = /^javascript:|^#/i;
const FILES = /\.(zip|pdf|xlsx?|docx?|pptx?|hwpx?|csv|exe|dmg|apk)([?#]|$)/i;

export class WalkRule {
  constructor(private readonly site: (url: string) => boolean) {}

  /** 열어 볼 것인가. 아니면 까닭, 까닭을 보일 것이 없으면 null */
  opens(page: PageSnap, { item, spot }: SpotAt): true | ShutWhy | null {
    const names = [item.name, item.text, spot.name].filter(Boolean);
    if (item.kind !== 'press' || item.plain || item.n === 0) return null;
    // 그림을 보고 붙인 이름이면 메뉴로 보일 때만
    if (item.guess && !item.guess.guess?.menu) return null;
    if (names.some((n) => LEAVE.test(n))) return 'leave';
    const does = (n: string) => DOES.test(n) || DOES_EN.test(n) || DeskPolicy.riskyName(n);
    const trait = page.trait(item);
    const place = (n: string) =>
      (!item.button && PLACE.test(n)) || (!!trait?.menu && WalkRule.branch(trait, n));
    if (names.some((n) => does(n) && !place(n))) return 'change';
    if (!trait || trait.toggle || !PageMap.keeps(spot.name) || WalkRule.row(page, item))
      return null;
    if (trait.href && !this.link(trait.href, item.url, trait.download)) return null;
    if (!item.button || trait.menu) return true;
    if (!names.some((n) => OPENS.test(n))) return null;
    return names.some((n) => EITHER.test(n)) && WalkRule.form(page) ? null : true;
  }

  /** 펼치는 메뉴의 머리이거나 다른 주소로 가는 메뉴 */
  private static branch({ folds, href }: PageTrait, name: string): boolean {
    return BRANCH.test(name) && (folds || (href !== '' && !SCRIPTED.test(href)));
  }

  private link(href: string, base: string, download: boolean): boolean {
    if (SCRIPTED.test(href)) return true;
    const url = URL.parse(href, base);
    return (
      !!url &&
      /^https?:$/.test(url.protocol) &&
      this.site(url.href) &&
      !download &&
      !FILES.test(url.pathname) &&
      !WalkRule.changes(url.href)
    );
  }

  /** 주소만 보아도 바꾸는 것인가 */
  static changes(raw: string): boolean {
    const url = URL.parse(raw);
    if (!url) return false;
    const words = `${url.pathname} ${url.search}`
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .split(/[^a-z]+/);
    return (
      words.some((w) => URL_VERBS.has(w)) ||
      url.searchParams.has('confirm') ||
      /(log|sign)[-_](out|off)/i.test(url.pathname)
    );
  }

  /** 글 · 날짜를 넣는 화면인가 (찾는 칸은 빼고) */
  private static form(page: PageSnap): boolean {
    return [...page.items.values()].some(
      (i) => ['text', 'rich', 'set'].includes(i.kind) && !i.search,
    );
  }

  /** 그 줄에 날짜 · 시각 · 건수나 칸막이가 함께 있다: 메뉴가 아니라 목록의 줄이다 */
  private static row(page: PageSnap, item: PageItem): boolean {
    const line = page.lines.find((l) => l.includes(`[${item.n}]`)) ?? '';
    return (
      line.includes('|') || /\d/.test(line.replace(/\[\d+\]/g, '').replace(/\(\d+\)|\d+\+?$/g, ''))
    );
  }

  /** 한꺼번에 많이 나온 것은 메뉴가 아니라 목록이다 */
  static list(fresh: readonly SpotAt[]): boolean {
    return fresh.filter(({ item }) => item.kind === 'press' && !item.button).length > LIST_MAX;
  }
}
