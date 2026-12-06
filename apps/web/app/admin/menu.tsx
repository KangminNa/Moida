// 콘솔 메뉴. 메뉴 하나 = app/admin/<주소>/ 폴더 하나 + 여기 한 줄. 기능이 생길 때 더한다.
// 독(DOCK)이 보는 화면들이고, 프로젝트가 처음 화면이다 (콘솔 K1 2026-12-06, docs/작업장.md 19장. 전에는 대화).
// 독은 화면 아래 가운데에 떠 있는 반투명 층이고 자리를 차지하지 않는다 (B2 2026-12-05).
// 서버 브라우저(/admin/browser)는 K1에 독에서 뺐다: 브라우저 작업 · 설정 › 사이트에서 연다.
// 뉴스레터(검색)는 2026-12-06에 그만둬 독에서 뺐다. 회원 · 약관은 설정 › 회원.
// Moida 2 S6 (2026-12-02, 콘솔 네 화면): 보관함은 대화 화면의 탭으로, 에이전트는 설정 칸의 첫 묶음으로 옮겼다. 주소는 그대로다.
// 설정에는 바꾸는 것만 둔다: 설정 묶음과 접어 둔 "고급" (MENU, 2026-11-15 화면 정리: 설정은 대화에서 하고 화면은 덜어 둔다).
// 아이콘 이름은 _ui/Icon.tsx의 선 아이콘이다 (2026-11-16 테마 B).

/** 새 대화 (K1부터 /admin은 프로젝트 목록) */
export const CHAT_HREF = '/admin/chat';
export const CHATS_HREF = '/admin/chats';
export const APPROVALS_HREF = '/admin/approvals';
/** 에이전트: 대표와 에이전트 (2026-11-21 팀 없는 에이전트). 설정 칸의 첫 묶음이고 설정을 열면 처음 보인다 (S6) */
const AGENTS_HREF = '/admin/agents';
/** 프로젝트 목록 = 콘솔의 첫 화면 (K1) */
export const HOME_HREF = '/admin';
/** 프로젝트 하나(/admin/projects/<id>). 목록 /admin/projects는 /admin으로 넘긴다 (K1) */
export const PROJECTS_HREF = '/admin/projects';
/** 브라우저 창 (B2-2): 서버 브라우저 화면 + 떠 있는 대화 칸. K1부터 독에 칸이 없다 (hidden, 브라우저 작업 · 설정 › 사이트에서 연다) */
export const BROWSER_HREF = '/admin/browser';
/** 독의 브라우저 칸을 그리게 하는 패키지 */
export const BROWSER_PLUGIN = 'browser-tabs';
/** 작업장의 작업 (docs/작업장.md 12.8): 목록과 작업 하나(/admin/rooms/<id>) */
export const ROOMS_HREF = '/admin/rooms';
/** 템플릿 (작업장 W4a, docs/작업장.md 15.1): 작업이 골라 쓰는 글 · 카드뉴스 · 화면의 틀 */
export const TEMPLATES_HREF = '/admin/templates';
/** 프로젝트 화면에 속한 주소 (K1): 목록 · 프로젝트 하나 · 작업. 작업은 프로젝트 판에서 열고, 프로젝트 없는 작업은 목록의 링크로 */
const PROJECT_PAGES = [
  { href: HOME_HREF, name: '프로젝트' },
  { href: PROJECTS_HREF, name: '프로젝트' },
  { href: ROOMS_HREF, name: '작업' },
];
/** 보관함 (2차 5단계): 결과물 · 스크랩 · 세션 · 위키를 한 목록으로. S6부터 대화 화면의 탭 */
export const LIBRARY_HREF = '/admin/library';
/** 설정 › AI 계정 */
export const AI_HREF = '/admin/ai';

/** 옆 칸(대화 목록 · 설정 메뉴)을 접어 둔 것을 기억하는 쿠키. 콘솔 틀(layout)이 서버에서 읽어 처음부터 그 모양으로 그린다 */
export const SIDE_COOKIE = 'moida_side';
/** 새 대화 (대화 목록 맨 위) */
export const NEW_CHAT = { href: CHAT_HREF, name: '새 대화', icon: 'new' };

/** 탭 하나: 그 화면의 주소. also의 주소에 있어도 이 탭이 켜진다 (대화 탭: 새 대화 · 대화 하나) */
export type SectionTab = { href: string; name: string; also?: readonly string[] };

/** 보관함의 페이지들 (대화 화면의 탭, S6) */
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
  side: boolean;
  /** 독에 칸이 없는 화면 (브라우저, K1): 창 모양 · 넘기는 방향만 이 화면을 따른다 */
  hidden: boolean;
  tabs: readonly SectionTab[];
  pages: readonly { href: string; name: string }[];
}[] = [
  {
    key: 'projects',
    href: HOME_HREF,
    name: '프로젝트',
    icon: 'store',
    side: false,
    hidden: false,
    tabs: [],
    pages: PROJECT_PAGES,
  },
  {
    key: 'chat',
    href: CHAT_HREF,
    name: '대화',
    icon: 'chat',
    side: true,
    hidden: false,
    tabs: [{ href: CHAT_HREF, name: '대화', also: [CHATS_HREF] }, ...LIBRARY_PAGES],
    pages: [NEW_CHAT, { href: CHATS_HREF, name: '대화' }, ...LIBRARY_PAGES],
  },
  {
    key: 'approvals',
    href: APPROVALS_HREF,
    name: '승인',
    icon: 'approve',
    side: false,
    hidden: false,
    tabs: [],
    pages: [{ href: APPROVALS_HREF, name: '승인' }],
  },
  {
    key: 'browser',
    href: BROWSER_HREF,
    name: '브라우저',
    icon: 'site',
    side: false,
    hidden: true,
    tabs: [],
    pages: [{ href: BROWSER_HREF, name: '브라우저' }],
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
      { href: TEMPLATES_HREF, name: '템플릿', icon: 'task' },
    ],
  },
  {
    label: '설정',
    advanced: false,
    items: [
      { href: AI_HREF, name: 'AI 계정', icon: 'key' },
      { href: '/admin/external-tools', name: '커넥터', icon: 'plug' },
      { href: '/admin/site', name: '사이트', icon: 'site' },
      { href: '/admin/members', name: '회원', icon: 'user' },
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

/** 콘솔 주소 → 속한 화면과 그 안의 페이지. 가장 길게 맞는 주소가 이긴다 (대화 › 결과물), /admin은 그 주소만. 독에 없으면 설정 */
export function placeOf(pathname: string | null): {
  section: (typeof DOCK)[number] | typeof SETTINGS_SECTION;
  index: number;
  page: { href: string; name: string } | null;
} {
  const path = pathname ?? '';
  const fits = (href: string) =>
    path === href || (href !== HOME_HREF && path.startsWith(`${href}/`));
  let found: ReturnType<typeof placeOf> | null = null;
  for (const [index, section] of DOCK.entries())
    for (const page of section.pages)
      if (fits(page.href) && page.href.length > (found?.page?.href.length ?? 0))
        found = { section, index, page };
  if (found) return found;
  const item = MENU.flatMap((g) => g.items).find((i) => fits(i.href)) ?? null;
  return { section: SETTINGS_SECTION, index: DOCK.length, page: item };
}
