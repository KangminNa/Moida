// 콘솔 메뉴. 메뉴 하나 = app/admin/<주소>/ 폴더 하나 + 여기 한 줄. 기능이 생길 때 더한다.
// 왼쪽에 떠 있는 독(DOCK)이 보는 화면 셋(대화 · 승인 · 프로젝트)이고, 대화가 처음 화면이다 (2026-11-16 떠 있는 화면, 스토어 1-5).
// Moida 2 S6 (2026-12-02, 콘솔 네 화면): 보관함은 대화 화면의 탭으로, 에이전트는 설정 칸의 첫 묶음으로 옮겼다. 주소는 그대로다.
// 설정에는 바꾸는 것만 둔다: 설정 묶음과 접어 둔 "고급" (MENU, 2026-11-15 화면 정리: 설정은 대화에서 하고 화면은 덜어 둔다).
// 아이콘 이름은 _ui/Icon.tsx의 선 아이콘이다 (2026-11-16 테마 B).

export const CHAT_HREF = '/admin';
export const CHATS_HREF = '/admin/chats';
export const APPROVALS_HREF = '/admin/approvals';
/** 에이전트: 대표와 에이전트 (2026-11-21 팀 없는 에이전트). 설정 칸의 첫 묶음이고 설정을 열면 처음 보인다 (S6) */
const AGENTS_HREF = '/admin/agents';
/** 프로젝트 (docs/운영.md 13.2, P1: 독의 "앱"을 넓혔다. 주소는 그대로): 프로젝트 목록(앱 · 저장소) · 스토어(앱 만들기) · 앱 관리(/admin/store/<앱 id>) */
export const STORE_HREF = '/admin/store';
/** 보관함 (2차 5단계): 결과물 · 페이지 · 스크랩 · 세션 · 위키를 한 목록으로. S6부터 대화 화면의 탭 */
/** 저장소 프로젝트 하나 (/admin/projects/<id>). 목록은 STORE_HREF */
export const PROJECTS_HREF = '/admin/projects';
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
  { href: `${LIBRARY_HREF}/pages`, name: '페이지' },
  { href: `${LIBRARY_HREF}/basket`, name: '스크랩' },
  { href: '/admin/wiki', name: '위키' },
  { href: '/admin/sessions', name: '세션' },
];

/**
 * 독 (2026-11-16 떠 있는 화면): 보는 화면 셋. 이 순서가 화면이 위아래로 넘어가는 방향이다 (page-flip.ts).
 * pages는 그 화면에 속한 주소들이고, tabs가 있으면 카드 위에 탭 줄로 보인다. side면 옆 칸(대화 목록)이 있다.
 * 설정(SETTINGS_SECTION)은 독의 아래 묶음이고, 그 밖의 콘솔 주소는 모두 설정에 속한다.
 */
export const DOCK: readonly {
  key: string;
  href: string;
  name: string;
  icon: string;
  side: boolean;
  tabs: readonly SectionTab[];
  pages: readonly { href: string; name: string }[];
}[] = [
  {
    key: 'chat',
    href: CHAT_HREF,
    name: '대화',
    icon: 'chat',
    side: true,
    tabs: [{ href: CHAT_HREF, name: '대화', also: [CHATS_HREF] }, ...LIBRARY_PAGES],
    pages: [NEW_CHAT, { href: CHATS_HREF, name: '대화' }, ...LIBRARY_PAGES],
  },
  {
    key: 'approvals',
    href: APPROVALS_HREF,
    name: '승인',
    icon: 'approve',
    side: false,
    tabs: [],
    pages: [{ href: APPROVALS_HREF, name: '승인' }],
  },
  {
    key: 'apps',
    href: STORE_HREF,
    name: '프로젝트',
    icon: 'store',
    side: false,
    tabs: [
      { href: STORE_HREF, name: '프로젝트', also: [PROJECTS_HREF] },
      { href: `${STORE_HREF}/new`, name: '스토어' },
    ],
    pages: [
      { href: STORE_HREF, name: '프로젝트' },
      { href: `${STORE_HREF}/new`, name: '스토어' },
      { href: PROJECTS_HREF, name: '프로젝트' },
    ],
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
    label: '검색',
    advanced: false,
    items: [
      { href: '/admin/search', name: '검색 시험대', icon: 'compass' },
      { href: '/admin/search/cards', name: '카드', icon: 'box' },
      { href: '/admin/search/rules', name: '규칙', icon: 'tools' },
      { href: '/admin/search/judge', name: '판정', icon: 'check' },
      { href: '/admin/search/loop', name: '성적', icon: 'graph' },
      { href: '/admin/search/writes', name: '글 일', icon: 'post' },
      { href: '/admin/search/letters', name: '구독 메일', icon: 'mail' },
      { href: '/admin/search/collects', name: '수집', icon: 'database' },
      { href: '/admin/search/readers', name: '가입', icon: 'user' },
    ],
  },
  {
    label: '설정',
    advanced: false,
    items: [
      { href: AI_HREF, name: 'AI 계정', icon: 'key' },
      { href: '/admin/external-tools', name: '커넥터', icon: 'plug' },
      { href: '/admin/site', name: '사이트', icon: 'site' },
      { href: '/admin/notices', name: '알림', icon: 'bell' },
      { href: '/admin/session-tidy', name: '세션 정리', icon: 'session' },
      { href: '/admin/account', name: '계정', icon: 'user' },
      { href: '/admin/members', name: '회원 계정', icon: 'team' },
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
