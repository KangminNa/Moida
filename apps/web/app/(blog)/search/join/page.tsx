import type { Metadata } from 'next';
import { safeReturnPath } from '../../../_lib/return-path';
import { serverGet } from '../../../_lib/server-api';
import { JoinPanel } from '../../../_search/JoinPanel';
import { SearchFrame } from '../../../_search/SearchFrame';
import type { TermsNow } from '../../../_search/types';

// 검색 가입 · 로그인 (docs/검색.md 13b). 약관 둘이 모두 있어야 가입을 받는다. 끝나면 ?return=(이 사이트 안만)으로
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '가입 · 로그인 · 검색' };

type Props = { searchParams: Promise<{ return?: string }> };

export default async function SearchJoinPage({ searchParams }: Props) {
  const back = safeReturnPath((await searchParams).return, '/search');
  const terms = await serverGet<TermsNow>('/api/members/terms', true);
  return (
    <SearchFrame signedIn={false}>
      <section className="panel-card member-card" aria-label="가입 · 로그인">
        <h1>가입 · 로그인</h1>
        {back.startsWith('/search?q=') && (
          <p className="member-hint">메일 코드 하나로 가입하면 이 글을 바로 받아요.</p>
        )}
        {terms?.open ? (
          <JoinPanel terms={terms} back={back} />
        ) : (
          <p className="member-hint">아직 가입을 받지 않아요</p>
        )}
      </section>
    </SearchFrame>
  );
}
