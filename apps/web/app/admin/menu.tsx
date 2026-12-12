// 콘솔 메뉴. 메뉴 하나 = app/admin/<주소>/ 폴더 하나 + 여기 한 줄. 기능이 생길 때 더한다.
// 독(DOCK)이 보는 화면들이고, Moda와의 대화가 처음 화면이다 (2026-12-07 대화 먼저, docs/작업장.md 19.10. K1(2026-12-06)에는 프로젝트).
// 독은 화면 아래 가운데에 떠 있는 반투명 층이고 자리를 차지하지 않는다 (B2 2026-12-05).
// 2026-12-09 첫 화면 개편: 독은 대화 · 프로젝트 · 승인 · 브라우저, 끝에 설정 (2026-12-11 캘린더 C2: 승인 다음에 캘린더, 파일 D1: 캘린더 다음에 파일). Penpot 화면은 프로젝트 화면에 속한다 (디자인 작업에서 연다).
// 콘솔 U4 (2026-12-07, docs/작업장.md 19.11): 독은 Moda · 프로젝트 · 승인 · 브라우저(K1에 뺐다가 다시) · Penpot(U4c). 대화 목록은 없고
// 대화들은 Moda 화면에 구분선으로 이어진다. 보관함은 대화 화면의 탭에서 설정 나무로 옮겼다.
// 뉴스레터(검색)는 2026-12-06에 그만둬 독에서 뺐다. 작업장 회원은 2026-12-09에 없앴다 (함께 일하는 사람은 Penpot 자체 계정).
// Moida 2 S6 (2026-12-02, 콘솔 네 화면): 에이전트는 설정 칸의 첫 묶음으로 옮겼다. 주소는 그대로다.
// 설정에는 바꾸는 것만 둔다 (2026-11-15 화면 정리). 콘솔 U1(2026-12-06)부터 다섯 묶음의 나무(SETTINGS_TREE)다.
// 아이콘 이름은 _ui/Icon.tsx의 선 아이콘이다 (2026-11-16 테마 B).

/** 새 대화 (2026-12-07부터 /admin도 새 대화를 그린다) */
export const CHAT_HREF = '/admin/chat';
export const CHATS_HREF = '/admin/chats';
export const APPROVALS_HREF = '/admin/approvals';
/** 에이전트: 대표와 에이전트 (2026-11-21 팀 없는 에이전트). 설정 칸의 첫 묶음이고 설정을 열면 처음 보인다 (S6) */
const AGENTS_HREF = '/admin/agents';
/** 콘솔의 첫 화면 = Moda와의 새 대화 (2026-12-07 대화 먼저) */
export const HOME_HREF = '/admin';
/** 찾기 결과 (2026-12-12): 첫 화면 검색창의 Enter. 리서치 에이전트가 서버 브라우저로 읽어 조건에 맞는 것만 카드로 */
export const FIND_HREF = '/admin/find';
/** 프로젝트 목록과 하나(/admin/projects/<id>). 2026-12-07부터 목록은 여기 (K1에는 /admin) */
export const PROJECTS_HREF = '/admin/projects';
/** 브라우저 창 (B2-2, 콘솔 U4b): 서버 브라우저 화면 + 오른쪽 Moda 칸. K1에 독에서 뺐다가 U4에 다시 넣었다 */
export const BROWSER_HREF = '/admin/browser';
/** Penpot 화면 (콘솔 U4c): 디자인 파일 목록 + Penpot 편집기 + 오른쪽 Moda 칸 */
export const DESIGN_HREF = '/admin/design';
/** 캘린더 (C2, 2026-12-11): 일정 · 자동화 · 끝까지 모드의 시각 */
export const CALENDAR_HREF = '/admin/calendar';
/** 파일 (D1, 2026-12-11): 폴더 나무 · 파일 · 버전 · 휴지통. 원본은 Moida(Postgres)다 */
export const DRIVE_HREF = '/admin/drive';
/** 독의 브라우저 칸을 그리게 하는 패키지 */
export const BROWSER_PLUGIN = 'browser-tabs';
/** 작업장의 작업 (docs/작업장.md 12.8): 목록과 작업 하나(/admin/rooms/<id>) */
export const ROOMS_HREF = '/admin/rooms';
/** 템플릿 (작업장 W4a, docs/작업장.md 15.1): 작업이 골라 쓰는 글 · 카드뉴스 · 화면의 틀 */
export const TEMPLATES_HREF = '/admin/templates';
/** 프로젝트 화면에 속한 주소 (K1): 목록 · 프로젝트 하나 · 작업. 작업은 프로젝트 판에서 열고, 프로젝트 없는 작업은 목록의 링크로 */
const PROJECT_PAGES = [
  { href: PROJECTS_HREF, name: '프로젝트' },
  { href: ROOMS_HREF, name: '작업' },
  { href: DESIGN_HREF, name: 'Penpot' },
];
/** 보관함 (2차 5단계): 결과물 · 스크랩을 한 목록으로. U4부터 설정 나무의 묶음 */
export const LIBRARY_HREF = '/admin/library';
/** 설정 › AI 계정 */
export const AI_HREF = '/admin/ai';

/** 옆 칸(설정 메뉴)을 접어 둔 것을 기억하는 쿠키. 콘솔 틀(layout)이 서버에서 읽어 처음부터 그 모양으로 그린다 */
export const SIDE_COOKIE = 'moida_side';

/** 탭 하나: 그 화면의 주소. also의 주소에 있어도 이 탭이 켜진다 */
export type SectionTab = { href: string; name: string; also?: readonly string[] };

/**
 * 독 (2026-11-16 떠 있는 화면): 보는 화면들. 이 순서가 화면이 옆으로 넘어가는 방향이다 (page-flip.ts, B2부터 좌우).
 * pages는 그 화면에 속한 주소들이고, tabs가 있으면 카드 위에 탭 줄로 보인다. side면 옆 칸이 있다 (지금은 설정만).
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
    href: HOME_HREF,
    name: '대화',
    icon: 'chat',
    side: false,
    tabs: [],
    pages: [
      { href: HOME_HREF, name: '대화' },
      { href: CHAT_HREF, name: '새 대화' },
      { href: CHATS_HREF, name: '대화 목록' },
      { href: FIND_HREF, name: '찾기' },
    ],
  },
  {
    key: 'projects',
    href: PROJECTS_HREF,
    name: '프로젝트',
    icon: 'store',
    side: false,
    tabs: [],
    pages: PROJECT_PAGES,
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
    key: 'calendar',
    href: CALENDAR_HREF,
    name: '캘린더',
    icon: 'calendar',
    side: false,
    tabs: [],
    pages: [{ href: CALENDAR_HREF, name: '캘린더' }],
  },
  {
    key: 'drive',
    href: DRIVE_HREF,
    name: '파일',
    icon: 'folder',
    side: false,
    tabs: [],
    pages: [{ href: DRIVE_HREF, name: '파일' }],
  },
  {
    key: 'browser',
    href: BROWSER_HREF,
    name: '브라우저',
    icon: 'site',
    side: false,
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

/** 설정 › 시스템 › 처리 실패 (나무에 빨간 점이 붙는 화면) */
export const FAILED_EVENTS_HREF = '/admin/events';

/** 설정 나무의 잎: 화면 하나. hint는 "설정 찾기"가 함께 보는 설명 한 줄 */
export type SettingsLeaf = { href: string; name: string; icon: string; hint?: string };
/** 설정 나무의 가지: 묶음 하나 (그 안에 잎 · 가지) */
export type SettingsGroup = { label: string; items: readonly (SettingsLeaf | SettingsGroup)[] };

/** 기능 패키지 화면이 들어갈 묶음 (목록 파일 menu.group이 나무에 없을 때도 여기) */
export const PACKAGE_GROUP = '기능';

/**
 * 설정 나무 (콘솔 U1, 2026-12-06): 다섯 묶음 아래로 접는다. 기능 패키지 화면(목록 파일 menu)은 group과 같은 이름의 묶음 끝에 붙는다.
 * 전에는 평평한 묶음 넷과 접어 둔 "고급"이었다 (2026-11-15 화면 정리)
 */
export const SETTINGS_TREE: readonly SettingsGroup[] = [
  {
    label: '에이전트',
    items: [
      { href: AGENTS_HREF, name: '에이전트', icon: 'worker', hint: 'Moda 역할 엔진' },
      { href: '/admin/skills', name: '스킬', icon: 'puzzle', hint: '지시문 판' },
      { href: TEMPLATES_HREF, name: '템플릿', icon: 'task', hint: '글 카드뉴스 화면 틀' },
      { href: '/admin/profile', name: '나에 대한 기록', icon: 'user', hint: '선호 메모' },
      {
        label: '품질',
        items: [
          { href: '/admin/golden', name: '골든 과제', icon: 'check', hint: '채점' },
          { href: '/admin/trials', name: '설정 견주기', icon: 'check', hint: '시범 비교' },
          { href: '/admin/tasks', name: '작업 기록', icon: 'task', hint: '실행 기록' },
        ],
      },
    ],
  },
  {
    label: '연결',
    items: [
      { href: AI_HREF, name: 'AI 계정', icon: 'key', hint: 'Claude Codex Gemini 구독 API 키' },
      { href: '/admin/external-tools', name: 'MCP', icon: 'plug', hint: 'MCP API 만든 도구' },
      { href: '/admin/penpot', name: 'Penpot', icon: 'puzzle', hint: '디자인' },
    ],
  },
  { label: PACKAGE_GROUP, items: [] },
  {
    label: '보관함',
    items: [
      { href: LIBRARY_HREF, name: '보관함', icon: 'box', hint: '모아 둔 것 전체' },
      { href: `${LIBRARY_HREF}/outputs`, name: '결과물', icon: 'post', hint: '만든 파일' },
      { href: `${LIBRARY_HREF}/basket`, name: '스크랩', icon: 'photo', hint: '모아 둔 링크 메모' },
    ],
  },
  {
    label: '사람 · 보안',
    items: [
      { href: '/admin/account', name: '계정', icon: 'user', hint: '비밀번호 이름' },
      { href: '/admin/security', name: '보안', icon: 'lock', hint: '로그인 기록' },
      { href: '/admin/devices', name: '연결된 기기', icon: 'device', hint: '확장 CLI 토큰' },
    ],
  },
  {
    label: '시스템',
    items: [
      { href: '/admin/notices', name: '알림', icon: 'bell', hint: '푸시 메일' },
      { href: '/admin/site', name: '사이트', icon: 'site', hint: '이름 로고 주소' },
      { href: '/admin/schedules', name: '스케줄', icon: 'clock', hint: '반복 일' },
      { href: '/admin/runners', name: '러너', icon: 'runner', hint: '서버 내 컴퓨터' },
      { href: '/admin/plugins', name: '플러그인', icon: 'brick', hint: '켜기 끄기 설정' },
      { href: '/admin/tool-texts', name: 'MCP 도구 설명', icon: 'wrench', hint: '도구 글' },
      { href: FAILED_EVENTS_HREF, name: '처리 실패', icon: 'warn', hint: '이벤트 다시 시도' },
      { href: '/admin/errors', name: '오류', icon: 'wrench', hint: '모인 오류 Moda 고치기 PR' },
    ],
  },
];

/** 나무의 잎을 모두 (차례대로) */
export function settingsLeaves(
  groups: readonly (SettingsLeaf | SettingsGroup)[] = SETTINGS_TREE,
): SettingsLeaf[] {
  return groups.flatMap((g) => ('href' in g ? [g] : settingsLeaves(g.items)));
}

/** 콘솔 주소 → 속한 화면과 그 안의 페이지. 가장 길게 맞는 주소가 이긴다, /admin은 그 주소만. 독에 없으면 설정 */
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
  const item = settingsLeaves().find((i) => fits(i.href)) ?? null;
  return { section: SETTINGS_SECTION, index: DOCK.length, page: item };
}
