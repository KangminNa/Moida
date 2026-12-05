import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import type { SpaceInfo } from '../_account/types';
import { serverGet } from '../_lib/server-api';

// 첫 화면: 바깥은 검색창 하나라 검색(/search)으로 보낸다 (docs/검색.md, 2026-12-05 S9에 스토어 첫 화면을 없앴다).
// 아직 주인이 없으면 설치로. 예전 관리 시트 주소(?sheet=이름)는 콘솔 주소로 넘긴다
export const dynamic = 'force-dynamic';

const OLD_SHEETS: Record<string, string> = {
  sessions: '/admin/sessions',
  blog: '/admin/site',
  plugins: '/admin/plugins',
  devices: '/admin/devices',
  account: '/admin/account',
};

type Search = { sheet?: string; session?: string; error?: string };

export const metadata: Metadata = { title: 'Moida' };

function oldSheetPath({ sheet, session, error }: Search): string | null {
  const path = sheet ? OLD_SHEETS[sheet] : undefined;
  if (!path) return null;
  const query = new URLSearchParams();
  if (session) query.set('session', session);
  if (error) query.set('error', error);
  return query.size > 0 ? `${path}?${query}` : path;
}

export default async function Home({ searchParams }: { searchParams: Promise<Search> }) {
  const moved = oldSheetPath(await searchParams);
  if (moved) redirect(moved);
  const space = await serverGet<SpaceInfo>('/api/space', true);
  if (space && !space.installed) redirect('/install');
  redirect('/search');
}
