import { useEffect, useState } from 'react';
import { useAdminValue, useTeam } from '../_account/team';
import { api } from '../_lib/client-api';
import type { FailedEventList } from '../_platform/types';
import type { PackageEntry } from '../_plugins/package-types';
import { Icon } from '../_ui/Icon';
import { NewTabLink } from '../_ui/NewTabLink';
import { SOURCE_URL } from '../_ui/source';
import { ThemeToggle } from '../_ui/ThemeToggle';
import {
  FAILED_EVENTS_HREF,
  memberTree,
  PACKAGE_GROUP,
  SETTINGS_TREE,
  type SettingsGroup,
  type SettingsLeaf,
  settingsLeaves,
} from './menu';
import { TextSize } from './TextSize';

/** 펼친 묶음을 기억하는 곳 (이 브라우저만) */
const OPEN_KEY = 'moida_settings_open';
const OPEN_DEFAULT = ['에이전트', '연결', PACKAGE_GROUP];
/** 처리 실패가 생기면 알림이 함께 온다 (FailedEventsPanel과 같은 신호) */
const FAILED_TOPICS = ['platform.notification'];

/**
 * 설정 옆 칸의 메뉴 (콘솔 U1 2026-12-06): 다섯 묶음의 나무와 "설정 찾기".
 * 펼친 묶음은 이 브라우저에 기억하고, 지금 화면이 든 묶음은 늘 펼친다.
 * 기능 패키지는 목록 파일의 묶음(menu.group)과 같은 이름의 묶음에, 모르는 묶음이면 "기능"에 붙는다
 */
export function SettingsNav({
  pathname,
  packages,
}: {
  pathname: string | null;
  packages: readonly PackageEntry[];
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<readonly string[]>(OPEN_DEFAULT);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(OPEN_KEY) ?? 'null');
      if (Array.isArray(saved)) setOpen(saved.filter((x) => typeof x === 'string'));
    } catch {
      // 기억이 없거나 막혀 있으면 기본대로
    }
  }, []);
  const { admin } = useTeam();
  const failed = useAdminValue(
    'failed-events',
    () => api<FailedEventList>('GET', '/api/events/failed'),
    FAILED_TOPICS,
  );
  const failedCount = failed.data?.items.length ?? 0;
  const tree = admin ? withPackages(SETTINGS_TREE, packages) : memberTree(SETTINGS_TREE);
  const here = (href: string) => Boolean(pathname?.startsWith(href));

  function toggle(label: string) {
    const next = open.includes(label) ? open.filter((x) => x !== label) : [...open, label];
    setOpen(next);
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify(next));
    } catch {
      // 기억하지 못해도 지금 화면에서는 펼쳐진다
    }
  }

  const leaf = (item: SettingsLeaf) => (
    <a
      key={item.href}
      className="console-link"
      href={item.href}
      title={item.hint}
      aria-current={here(item.href) ? 'page' : undefined}
    >
      <Icon name={item.icon} />
      <span className="clamp-1">{item.name}</span>
      {item.href === FAILED_EVENTS_HREF && failedCount > 0 && (
        <span className="console-dot" role="img" aria-label={`처리 실패 ${failedCount}개`} />
      )}
    </a>
  );

  const group = (g: SettingsGroup, depth: number) => {
    const holdsHere = settingsLeaves([g]).some((i) => here(i.href));
    const isOpen = holdsHere || open.includes(g.label);
    return (
      <div key={g.label} className="console-tree" data-depth={depth}>
        <button
          type="button"
          className="console-branch"
          aria-expanded={isOpen}
          onClick={() => toggle(g.label)}
          disabled={holdsHere}
        >
          {g.label}
        </button>
        {isOpen && (
          <nav aria-label={g.label}>
            {g.items.map((i) => ('href' in i ? leaf(i) : group(i, depth + 1)))}
          </nav>
        )}
      </div>
    );
  };

  const words = query.trim().toLowerCase();
  const found = words
    ? settingsLeaves(tree).filter((i) => `${i.name} ${i.hint ?? ''}`.toLowerCase().includes(words))
    : [];
  return (
    <>
      <label className="console-find">
        <Icon name="search" />
        <input
          type="search"
          placeholder="설정 찾기"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      {words ? (
        <nav aria-label="찾은 설정">
          {found.map(leaf)}
          {found.length === 0 && <p className="console-label">맞는 설정 없음</p>}
        </nav>
      ) : (
        tree.map((g) => group(g, 0))
      )}
    </>
  );
}

/** 나무에 기능 패키지의 화면(/admin/p/<패키지>)을 붙인다 */
function withPackages(
  tree: readonly SettingsGroup[],
  packages: readonly PackageEntry[],
): SettingsGroup[] {
  const home = (p: PackageEntry) =>
    tree.some((g) => g.label === p.group) ? p.group : PACKAGE_GROUP;
  return tree.map((g) => ({
    label: g.label,
    items: [
      ...g.items,
      ...packages
        .filter((p) => home(p) === g.label)
        .map((p) => ({ href: `/admin/p/${p.plugin}`, name: p.name, icon: p.icon })),
    ],
  }));
}

/** 설정 옆 칸의 아래: 나 · 화면 밝기 · 글자 크기 · 사이트 열기 · 로그아웃 · 소스 */
export function ConsoleFoot({ ownerName }: { ownerName: string }) {
  async function logout() {
    await api('POST', '/api/auth/logout');
    // 바꿔치기: 지금 콘솔 화면을 기록에서 뺀다 (뒤로 가기는 콘솔의 bfcache 확인이 맡는다, 웹 UX U1)
    window.location.replace('/');
  }
  return (
    <div className="console-foot">
      <div className="console-me">
        <span className="avatar" aria-hidden="true">
          {ownerName.slice(0, 1)}
        </span>
        <span className="clamp-1">{ownerName}</span>
        <ThemeToggle />
      </div>
      <div className="console-me">
        <span className="console-me-label">글자</span>
        <TextSize />
      </div>
      <div className="console-foot-links">
        <a href="/">사이트 열기</a>
        <button type="button" onClick={logout}>
          로그아웃
        </button>
        <NewTabLink href={SOURCE_URL}>소스 · AGPL-3.0</NewTabLink>
      </div>
    </div>
  );
}
