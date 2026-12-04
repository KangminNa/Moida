import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { serverFetch } from '../../../_lib/server-api';
import { MePanel } from '../../../_search/MePanel';
import { SearchFrame } from '../../../_search/SearchFrame';
import type { ReaderMe } from '../../../_search/types';

// 내 정보 (docs/검색.md 13b). 가입한 사람만 (아니면 가입 화면으로)
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '내 정보 · 검색' };

export default async function SearchMePage() {
  const reply = await serverFetch<ReaderMe>('/api/readers/me');
  if (reply.status !== 200 || !reply.data) redirect('/search/join?return=%2Fsearch%2Fme');
  return (
    <SearchFrame signedIn>
      <MePanel me={reply.data} />
    </SearchFrame>
  );
}
