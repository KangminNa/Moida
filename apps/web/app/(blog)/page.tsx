import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { SpaceInfo } from '../_account/types';
import { serverFetch, serverGet } from '../_lib/server-api';
import { Intro } from './Intro';

// 첫 화면: 바깥 화면이 없다 (스토어 첫 화면은 2026-12-05 S9에, 검색(/search)은 2026-12-06에 없앴다).
// 공통 도메인(MOIDA_APPS_URL, apps.moida.ai.kr)으로 오면 소개 화면 (2026-12-08, 디자인 시안 C안). 그 밖에는
// 아직 주인이 없으면 설치로, 관리자는 콘솔로, 그 밖에는 로그인으로 (작업장 회원은 2026-12-09에 없앴다). 예전 관리 시트 주소(?sheet=이름)는 콘솔 주소로 넘긴다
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

/** 공통 도메인의 호스트 (설정하지 않았거나 주소가 아니면 null) */
function introHost(): string | null {
  try {
    return process.env.MOIDA_APPS_URL ? new URL(process.env.MOIDA_APPS_URL).host : null;
  } catch {
    return null;
  }
}

export default async function Home({ searchParams }: { searchParams: Promise<Search> }) {
  const host = introHost();
  if (host && (await headers()).get('host') === host) return <Intro />;
  const moved = oldSheetPath(await searchParams);
  if (moved) redirect(moved);
  const space = await serverGet<SpaceInfo>('/api/space', true);
  if (space && !space.installed) redirect('/install');
  const owner = await serverFetch<unknown>('/api/auth/me');
  redirect(owner.status === 200 ? '/admin' : '/login');
}
