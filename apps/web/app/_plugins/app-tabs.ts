'use client';

import { usePlugins } from '../_platform/live';
import { APP_TABS } from './appTabs.generated';
import type { AppTabEntry } from './package-types';

// 앱 관리에 더하는 플러그인 탭 (목록 파일 app.tab, 2026-12-01): 들어 있는 것(appTabs.generated.ts) 중 지금 동작 중인 플러그인의 것만.
// 탭의 주소 이름은 p-<플러그인> (앱 관리의 ?tab=)

/** 탭의 주소 이름 */
export function appTabKey(entry: AppTabEntry): `p-${string}` {
  return `p-${entry.plugin}`;
}

export function useAppTabs(): readonly AppTabEntry[] {
  const plugins = usePlugins();
  if (!plugins.data) return [];
  const active = new Set(plugins.data.plugins.filter((p) => p.active).map((p) => p.name));
  return APP_TABS.filter((t) => active.has(t.plugin));
}
