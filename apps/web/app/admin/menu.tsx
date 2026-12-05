// 콘솔 메뉴. 메뉴 하나 = app/admin/<주소>/ 폴더 하나 + 여기 한 줄. 기능이 생길 때 더한다.
// 독(DOCK)이 보는 화면들이고, 대화가 처음 화면이다 (2026-11-16 떠 있는 화면, 스토어 1-5).
// 2026-12-05 브라우저가 중심(B2, docs/브라우저.md 11장): 독은 화면 아래 가운데에 떠 있는 반투명 층이고 자리를 차지하지 않는다.
// 내 작업의 첫 독 칸은 서버 브라우저(browser-tabs 패키지 화면)다. 패키지가 꺼져 있으면 그 칸은 보이지 않는다.
// 작업장 W1c (2026-12-05, docs/작업장.md 3장): 독 맨 위의 전환으로 두 공간을 오간다. 뉴스레터는 검색(탭 아홉) · 승인, 내 작업은 대화 · 승인 · 프로젝트 · 작업.
// Moida 2 S6 (2026-12-02, 콘솔 네 화면): 보관함은 대화 화면의 탭으로, 에이전트는 설정 칸의 첫 묶음으로 옮겼다. 주소는 그대로다.
// 설정에는 바꾸는 것만 둔다: 설정 묶음과 접어 둔 "고급" (MENU, 2026-11-15 화면 정리: 설정은 대화에서 하고 화면은 덜어 둔다).
// 아이콘 이름은 _ui/Icon.tsx의 선 아이콘이다 (2026-11-16 테마 B).

export const CHAT_HREF = '/admin';
export const CHATS_HREF = '/admin/chats';
export const APPROVALS_HREF = '/admin/approvals';
/** 에이전트: 대표와 에이전트 (2026-11-21 팀 없는 에이전트). 설정 칸의 첫 묶음이고 설정을 열면 처음 보인다 (S6) */
const AGENTS_HREF = '/admin/agents';
/** 프로젝트 (docs/운영.md 13.2): 목록과 프로젝트 하나(/admin/projects/<id>). 스토어 · 앱 관리는 2026-12-05 S9에 없앴다 */
export const PROJECTS_HREF = '/admin/projects';
/** 브라우저 창 (B2-2): 서버 브라우저 화면 + 떠 있는 대화 칸. 독 내 작업의 첫 칸. 사이트 · 도구 · 클릭은 설정의 패키지 화면(/admin/p/browser-tabs) */
export const BROWSER_HREF = '/admin/browser';
/** 독의 브라우저 칸을 그리게 하는 패키지 */
export const BROWSER_PLUGIN = 'browser-tabs';
/** 작업장의 작업 (docs/작업장.md 12.8): 목록과 작업 하나(/admin/rooms/<id>) */
export const ROOMS_HREF = '/admin/rooms';
/** 템플릿 (작업장 W4a, docs/작업장.md 15.1): 작업이 골라 쓰는 글 · 카드뉴스 · 화면의 틀 */
export const TEMPLATES_HREF = '/admin/templates';
/** 작업 화면의 탭: 작업 · 템플릿 */
/** 프로젝트 화면의 탭 (B2 2026-12-05): 작업 · 템플릿은 독의 따로 된 칸이었다. 프로젝트 → 작업 모델(C) 전까지 탭으로 둔다 */
const PROJECT_PAGES = [
  { href: PROJECTS_HREF, name: '프로젝트' },
  { href: ROOMS_HREF, name: '작업' },
  { href: TEMPLATES_HREF, name: '템플릿' },
];
/** 뉴스레터 공간의 첫 화면: 검색 시험대 (docs/작업장.md 3장) */
const SEARCH_HREF = '/admin/search';
/** 보관함 (2차 5단계): 결과물 · 스크랩 · 세션 · 위키를 한 목록으로. S6부터 대화 화면의 탭 */
export const LIBRARY_HREF = '/admin/library';
/** 설정 › AI 계정 */
export const AI_HREF = '/admin/ai';

/** 옆 칸(대화 목록 · 설정 메뉴)을 접어 둔 것을 기억하는 쿠키. 콘솔 틀(layout)이 서버에서 읽어 처음부터 그 모양으로 그린다 */
export const SIDE_COOKIE = 'moida_side';
/** 마지막에 본 공간(뉴스레터 · 내 작업)을 기억하는 쿠키. 두 공간이 함께 쓰는 승인 · 설정에서 독을 그 공간으로 그린다 */
export const SPACE_COOKIE = 'moida_space';

/** 콘솔의 두 공간 (작업장 W-D1): 뉴스레터와 내 작업. 설정 · 승인은 함께 쓴다 */
export type ConsoleSpace = 'news' | 'work';
export const CONSOLE_SPACES: readonly { key: ConsoleSpace; name: string; href: string }[] = [
  { key: 'news', name: '뉴스레터', href: SEARCH_HREF },
  { key: 'work', name: '내 작업', href: CHAT_HREF },
];

/** 새 대화 (대화 목록 맨 위) */
export const NEW_CHAT = { href: CHAT_HREF, name: '새 대화', icon: 'new' };

/** 탭 하나: 그 화면의 주소. also의 주소에 있어도 이 탭이 켜진다 (대화 탭: 새 대화 · 대화 하나) */
export type SectionTab = { href: string; name: string; also?: readonly string[] };

/** 보관함의 페이지들 (대화 화면의 탭, S6) */
/** 뉴스레터 공간의 검색 화면들 (탭 줄). 2026-12-05 W1c 전에는 설정 칸의 "검색" 묶음이었다 */
const SEARCH_PAGES = [
  { href: SEARCH_HREF, name: '시험대' },
  { href: '/admin/search/cards', name: '카드' },
  { href: '/admin/search/rules', name: '규칙' },
  { href: '/admin/search/judge', name: '판정' },
  { href: '/admin/search/loop', name: '성적' },
  { href: '/admin/search/writes', name: '글 일' },
  { href: '/admin/search/letters', name: '구독 메일' },
  { href: '/admin/search/collects', name: '수집' },
  { href: '/admin/search/readers', name: '가입' },
];

const LIBRARY_PAGES = [
  { href: LIBRARY_HREF, name: '보관함' },
  { href: `${LIBRARY_HREF}/outputs`, name: '결과물' },
  { href: `${LIBRARY_HREF}/basket`, name: '스크랩' },
  { href: '/admin/wiki', name: '위키' },
  { href: '/admin/sessions', name: '세션' },
];

/**
 * 독 (2026-11-16 떠 있는 화면): 보는 화면들. 이 순서가 화면이 옆으로 넘어가는 방향이다 (page-flip.ts, B2부터 좌우).
 * pages는 그 화면에 속한 주소들이고, tabs가 있으면 카드 위에 탭 줄로 보인다. side면 옆 칸(대화 목록)이 있다.
 * 설정(SETTINGS_SECTION)은 독의 아래 묶음이고, 그 밖의 콘솔 주소는 모두 설정에 속한다.
 */
export const DOCK: readonly {
  key: string;
  href: string;
  name: string;
  icon: string;
  /** 속한 공간. both면 두 공간에 함께 보인다 (승인) */
  space: ConsoleSpace | 'both';
  side: boolean;
  tabs: readonly SectionTab[];
  pages: readonly { href: string; name: string }[];
}[] = [
  {
    key: 'search',
    href: SEARCH_HREF,
    name: '검색',
    icon: 'compass',
    space: 'news',
    side: false,
    tabs: SEARCH_PAGES,
    pages: SEARCH_PAGES,
  },
  {
    key: 'browser',
    href: BROWSER_HREF,
    name: '브라우저',
    icon: 'site',
    space: 'work',
    side: false,
    tabs: [],
    pages: [{ href: BROWSER_HREF, name: '브라우저' }],
  },
  {
    key: 'chat',
    href: CHAT_HREF,
    name: '대화',
    icon: 'chat',
    space: 'work',
    side: true,
    tabs: [{ href: CHAT_HREF, name: '대화', also: [CHATS_HREF] }, ...LIBRARY_PAGES],
    pages: [NEW_CHAT, { href: CHATS_HREF, name: '대화' }, ...LIBRARY_PAGES],
  },
  {
    key: 'approvals',
    href: APPROVALS_HREF,
    name: '승인',
    icon: 'approve',
    space: 'both',
    side: false,
    tabs: [],
    pages: [{ href: APPROVALS_HREF, name: '승인' }],
  },
  {
    key: 'projects',
    href: PROJECTS_HREF,
    name: '프로젝트',
    icon: 'store',
    space: 'work',
    side: false,
    tabs: PROJECT_PAGES,
    pages: PROJECT_PAGES,
  },
];

/** 독 아래 묶음의 설정: 옆 칸이 설정 메뉴(MENU)다 */
export const SETTINGS_SECTION = {
  key: 'settings',
  href: AGENTS_HREF,
  name: '설정',
  icon: 'gear',
  side: true,
  tabs: [] as readonly SectionTab[],
  pages: [] as { href: string; name: string }[],
};

/** 설정 칸의 묶음. advanced는 "고급" 안에 접어 둔다 (대화로 하게 될 것 · 직접 손볼 때만 쓰는 것) */
export const MENU = [
  {
    label: '에이전트',
    advanced: false,
    items: [
      { href: AGENTS_HREF, name: '에이전트', icon: 'worker' },
      { href: '/admin/profile', name: '나에 대한 기록', icon: 'user' },
      { href: '/admin/golden', name: '골든 과제', icon: 'check' },
      { href: '/admin/trials', name: '설정 견주기', icon: 'check' },
      { href: '/admin/tasks', name: '작업 기록', icon: 'task' },
      { href: '/admin/skills', name: '스킬', icon: 'puzzle' },
    ],
  },
  {
    label: '설정',
    advanced: false,
    items: [
      { href: AI_HREF, name: 'AI 계정', icon: 'key' },
      { href: '/admin/external-tools', name: '커넥터', icon: 'plug' },
      { href: '/admin/site', name: '사이트', icon: 'site' },
      { href: '/admin/penpot', name: 'Penpot', icon: 'puzzle' },
      { href: '/admin/notices', name: '알림', icon: 'bell' },
      { href: '/admin/session-tidy', name: '세션 정리', icon: 'session' },
      { href: '/admin/account', name: '계정', icon: 'user' },
      { href: '/admin/security', name: '보안', icon: 'lock' },
    ],
  },
  {
    label: '일',
    advanced: true,
    items: [
      { href: '/admin/schedules', name: '스케줄', icon: 'clock' },
      { href: '/admin/events', name: '처리 실패', icon: 'warn' },
    ],
  },
  {
    label: '연결',
    advanced: true,
    items: [
      { href: '/admin/runners', name: '러너', icon: 'runner' },
      { href: '/admin/devices', name: '연결된 기기', icon: 'device' },
      { href: '/admin/plugins', name: '플러그인', icon: 'brick' },
      { href: '/admin/tool-texts', name: 'MCP 도구 설명', icon: 'wrench' },
    ],
  },
];

/** 콘솔 주소 → 속한 화면과 그 안의 페이지. 가장 길게 맞는 주소가 이긴다 (대화 › 결과물). 독에 없으면 설정 */
export function placeOf(pathname: string | null): {
  section: (typeof DOCK)[number] | typeof SETTINGS_SECTION;
  index: number;
  page: { href: string; name: string } | null;
} {
  const path = pathname ?? '';
  const fits = (href: string) =>
    path === href || (href !== CHAT_HREF && path.startsWith(`${href}/`));
  let found: ReturnType<typeof placeOf> | null = null;
  for (const [index, section] of DOCK.entries())
    for (const page of section.pages)
      if (fits(page.href) && page.href.length > (found?.page?.href.length ?? 0))
        found = { section, index, page };
  if (found) return found;
  const item = MENU.flatMap((g) => g.items).find((i) => fits(i.href)) ?? null;
  return { section: SETTINGS_SECTION, index: DOCK.length, page: item };
}

/** 독에 그릴 공간: 그 화면이 한 공간의 것이면 그 공간, 함께 쓰는 화면(승인 · 설정)이면 마지막에 본 공간 */
export function spaceOf(
  section: ReturnType<typeof placeOf>['section'],
  remembered: string | undefined,
): ConsoleSpace {
  if ('space' in section && section.space !== 'both') return section.space;
  return remembered === 'news' ? 'news' : 'work';
}
