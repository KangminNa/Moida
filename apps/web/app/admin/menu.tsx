// 콘솔 메뉴. 메뉴 하나 = app/admin/<주소>/ 폴더 하나 + 여기 한 줄. 기능이 생길 때 더한다.
// 독(DOCK)이 보는 화면들이고, 작업 화면(Moda와의 대화)이 처음 화면이다 (2026-12-07 대화 먼저, docs/작업장.md 19.10. K1(2026-12-06)에는 프로젝트).
// 독은 창 왼쪽의 세로 막대다 (B2 2026-12-05에는 아래 가운데에 떠 있었고, 2026-12-18 작업 화면 다시 그리기에 옮겼다. 폰은 아래 막대).
// 독은 앱의 왼쪽 막대와 같은 차례다 (2026-12-30): 작업 · 알림 · 진행판 · 연결 · 승인 · 파일 · 브라우저 · 컴퓨터, 끝에 설정. 알림 · 진행판 · 연결은 ConsoleDock이 끼운다.
// 프로젝트는 작업 화면의 왼쪽 목록에 있어 칸을 따로 두지 않는다. 보관함은 설정 나무에 있다.
// 작업장 · Penpot · 캘린더 · 웹에서 찾기는 2026-12-16에 지웠다 (R1~R4).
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
/** 프로젝트 목록과 하나(/admin/projects/<id>). 2026-12-07부터 목록은 여기 (K1에는 /admin) */
export const PROJECTS_HREF = '/admin/projects';
/** 컴퓨터 (H1, 독 H1d 2026-12-17): 허브 앱을 깐 컴퓨터마다 지금 하는 일 · 권한 · 멈춤. ?hub=<id>로 하나를 고른다 */
export const HUBS_HREF = '/admin/hubs';
export const HUB_COMMANDS_HREF = '/admin/hubs/commands';
/** 앱별 사용법 (V3b): ?note=<id>로 하나를 고른다 */
export const HUB_NOTES_HREF = '/admin/hubs/notes';
/** 브라우저 창 (B2-2, 콘솔 U4b): 서버 브라우저 화면 + 오른쪽 Moda 칸. K1에 독에서 뺐다가 U4에 다시 넣었다 */
export const BROWSER_HREF = '/admin/browser';
/** 파일 (D1, 2026-12-11): 폴더 나무 · 파일 · 버전 · 휴지통. 원본은 Moida(Postgres)다 */
export const DRIVE_HREF = '/admin/drive';
/** 독의 브라우저 칸을 그리게 하는 패키지 */
export const BROWSER_PLUGIN = 'browser-tabs';
/** 진행판: 작업 화면의 가운데 (work-tabs.ts) */
export const BOARD_HREF = `${HOME_HREF}?view=board`;
/** 연결한 MCP · API · 만든 도구. 설정 나무의 화면이고 독에서도 바로 간다 */
export const TOOLS_HREF = '/admin/external-tools';
/** 보관함 (2차 5단계): 결과물 · 스크랩을 한 목록으로. U4부터 설정 나무의 묶음 */
export const LIBRARY_HREF = '/admin/library';
/** 팀원 (O5a): 초대 · 내보내기 */
export const MEMBERS_HREF = '/admin/members';
/** 세션: 모인 세션 찾기 (팀원의 설정은 여기서 시작한다) */
const SESSIONS_HREF = '/admin/sessions';
/** 되풀이된 지적의 규칙: 팀원도 자기 것을 본다 */
const RULES_HREF = '/admin/rules';
const ACCOUNT_HREF = '/admin/account';
/** 설정 › 서버의 AI 계정 */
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
    name: '작업',
    icon: 'stack',
    side: false,
    tabs: [],
    pages: [
      { href: HOME_HREF, name: '작업' },
      { href: CHAT_HREF, name: '새 대화' },
      { href: CHATS_HREF, name: '대화 목록' },
      { href: PROJECTS_HREF, name: '프로젝트' },
    ],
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
  {
    key: 'hubs',
    href: HUBS_HREF,
    name: '컴퓨터',
    icon: 'device',
    side: false,
    tabs: [
      { href: HUBS_HREF, name: '컴퓨터' },
      { href: HUB_COMMANDS_HREF, name: '명령' },
      { href: HUB_NOTES_HREF, name: '사용법' },
    ],
    pages: [
      { href: HUBS_HREF, name: '컴퓨터' },
      { href: HUB_COMMANDS_HREF, name: '명령' },
      { href: HUB_NOTES_HREF, name: '사용법' },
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
      { href: '/admin/profile', name: '나에 대한 기록', icon: 'user', hint: '선호 메모' },
      { href: '/admin/tasks', name: '작업 기록', icon: 'task', hint: '실행 기록' },
      { href: SESSIONS_HREF, name: '세션', icon: 'chat', hint: 'Claude Code Codex Moda 세션' },
      { href: RULES_HREF, name: '규칙', icon: 'check', hint: '되풀이한 말 지적' },
    ],
  },
  {
    label: '연결',
    items: [
      {
        href: AI_HREF,
        name: '서버의 AI 계정',
        icon: 'key',
        hint: 'Claude Codex Gemini 구독 API 키',
      },
      { href: TOOLS_HREF, name: '연결', icon: 'plug', hint: '서비스 사이트 MCP API 만든 도구' },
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
      { href: MEMBERS_HREF, name: '팀원', icon: 'user', hint: '초대 내보내기 팀' },
      { href: ACCOUNT_HREF, name: '계정', icon: 'user', hint: '비밀번호 이름' },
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
      { href: '/admin/runners', name: '러너', icon: 'runner', hint: '서버 러너 · 코드 칸' },
      { href: '/admin/plugins', name: '플러그인', icon: 'brick', hint: '켜기 끄기 설정' },
      { href: '/admin/tool-texts', name: 'MCP 도구 설명', icon: 'wrench', hint: '도구 글' },
      { href: FAILED_EVENTS_HREF, name: '처리 실패', icon: 'warn', hint: '이벤트 다시 시도' },
    ],
  },
];

/** 팀원에게 여는 콘솔 화면 (O5a, docs/팀.md): 작업 화면 · 대화 · 컴퓨터 · 세션 · 규칙 · 팀원 · 계정. 나머지는 관리자만 */
const MEMBER_HREFS = [
  HOME_HREF,
  CHATS_HREF,
  HUBS_HREF,
  SESSIONS_HREF,
  RULES_HREF,
  MEMBERS_HREF,
  ACCOUNT_HREF,
];
/** 팀원의 설정은 세션에서 시작한다 */
export const MEMBER_SETTINGS_HREF = SESSIONS_HREF;

/** 팀원이 이 주소를 볼 수 있는가. 컴퓨터의 명령 · 사용법은 관리자만 */
export function memberMay(pathname: string | null): boolean {
  const path = pathname ?? '';
  if (path.startsWith(HUB_COMMANDS_HREF) || path.startsWith(HUB_NOTES_HREF)) return false;
  return MEMBER_HREFS.some((h) => path === h || (h !== HOME_HREF && path.startsWith(`${h}/`)));
}

/** 팀원에게 보이는 잎만 남긴 설정 나무 */
export function memberTree(groups: readonly SettingsGroup[]): SettingsGroup[] {
  return groups
    .map((g) => ({
      label: g.label,
      items: g.items.flatMap((i): (SettingsLeaf | SettingsGroup)[] =>
        'href' in i ? (memberMay(i.href) ? [i] : []) : memberTree([i]),
      ),
    }))
    .filter((g) => g.items.length > 0);
}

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
