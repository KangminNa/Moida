import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { serverFetch } from '../../../_lib/server-api';
import { MemberRoomPanel } from '../../../_workshop/MemberRoomPanel';
import type { MemberRoom } from '../../../_workshop/types';
import { joinPath, WorkFrame } from '../../../_workshop/WorkFrame';

// 작업 하나 (회원, docs/작업장.md 12.8): 결과물 · 버전 · 댓글을 참여 권한만큼, 기억(?tab=brief)은 보기만, 요청(?tab=requests)은 요청 권한 이상, 발행(?tab=publish, W4c)은 보기 · 편집 권한 이상은 계획 올리기, 대화(?tab=talk, W3c)는 대화 권한, AI 연결(?tab=ai, W3d)은 편집 권한 이상. 참여하지 않았으면 없는 화면(404)
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '작업', robots: { index: false } };

type Tab = 'brief' | 'requests' | 'publish' | 'talk' | 'ai';
const TABS = new Set<string>(['brief', 'requests', 'publish', 'talk', 'ai']);

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ item?: string; tab?: string }>;
};

export default async function WorkRoomPage({ params, searchParams }: Props) {
  const { id } = await params;
  const { item, tab } = await searchParams;
  const reply = await serverFetch<MemberRoom>(`/api/w/rooms/${encodeURIComponent(id)}`);
  if (reply.status === 401) redirect(joinPath(`/w/${id}`));
  if (reply.status !== 200 || !reply.data) notFound();
  return (
    <WorkFrame>
      <MemberRoomPanel
        room={reply.data.room}
        role={reply.data.role}
        itemId={item ?? null}
        tab={TABS.has(tab ?? '') ? (tab as Tab) : 'board'}
      />
    </WorkFrame>
  );
}
