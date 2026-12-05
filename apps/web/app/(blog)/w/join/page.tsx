import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { serverFetch } from '../../../_lib/server-api';
import { AcceptPanel } from '../../../_workshop/AcceptPanel';
import type { MemberRoomList } from '../../../_workshop/types';
import { joinPath, WorkFrame } from '../../../_workshop/WorkFrame';

// 참여 청하기 (docs/작업장.md 5장): 관리자가 나눈 참여 링크 /w/join?t=. 청하면 관리자의 승인을 기다린다. 로그인하지 않았으면 가입 · 로그인한 뒤 이 주소로 돌아온다
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '참여 청하기', robots: { index: false } };

type Props = { searchParams: Promise<{ t?: string }> };

export default async function WorkJoinPage({ searchParams }: Props) {
  const t = ((await searchParams).t ?? '').slice(0, 120);
  const signedIn = (await serverFetch<MemberRoomList>('/api/w/rooms')).status !== 401;
  if (t && !signedIn) redirect(joinPath(`/w/join?t=${encodeURIComponent(t)}`));
  return (
    <WorkFrame>
      <section className="stack" aria-label="참여 청하기">
        <h1>참여 청하기</h1>
        {t ? (
          <AcceptPanel mode="join" token={t} />
        ) : (
          <p className="error" role="alert">
            맞지 않는 링크예요. 받은 링크를 다시 눌러 주세요
          </p>
        )}
      </section>
    </WorkFrame>
  );
}
