import { AppPanel, type AppTab } from './AppPanel';

export const metadata = { title: '앱 관리 · Moida', robots: { index: false } };

const TABS: readonly AppTab[] = [
  'overview',
  'community',
  'members',
  'menus',
  'posts',
  'code',
  'qa',
  'data',
  'modules',
  'functions',
  'settings',
];

// 앱 관리 (스토어 1-5, 시안 4번): /admin/store/<앱 id>?tab=개요 · 커뮤니티(3-2) · 메뉴 · 글 · 코드(스토어 1-6) · QA(스토어 16) · 설정.
// 플러그인 탭 p-<플러그인>(목록 파일 app.tab, 2026-12-01: 메일의 구독자). 앱 종류에 없는 탭은 패널이 개요로 본다. 읽기 · 쓰기는 패널이 한다.
export default async function AppManagePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const [{ id }, { tab }] = await Promise.all([params, searchParams]);
  // 플러그인 탭(p-<플러그인>)은 패널이 켜진 플러그인인지 보고 고른다
  const plugin = tab && /^p-[a-z0-9-]{1,40}$/.test(tab) ? (tab as `p-${string}`) : null;
  const current: AppTab = TABS.find((t) => t === tab) ?? plugin ?? 'overview';
  return (
    <section className="console-inner narrow" aria-label="앱 관리">
      <AppPanel id={id} tab={current} />
    </section>
  );
}
