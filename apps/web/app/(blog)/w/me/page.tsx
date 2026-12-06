import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import type { Member } from '../../../_account/types';
import { serverFetch } from '../../../_lib/server-api';
import { MePanel } from '../../../_workshop/MePanel';
import { joinPath, WorkFrame } from '../../../_workshop/WorkFrame';

// 회원의 내 정보 (docs/작업장.md 12.1, 2026-12-06 전에는 /search/me). 로그인하지 않았으면 가입 · 로그인으로
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '내 정보', robots: { index: false } };

export default async function MePage() {
  const reply = await serverFetch<Member>('/api/members/me');
  if (reply.status === 401 || !reply.data) redirect(joinPath('/w/me'));
  return (
    <WorkFrame>
      <MePanel me={reply.data} />
    </WorkFrame>
  );
}
