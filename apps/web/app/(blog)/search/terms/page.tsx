import type { Metadata } from 'next';
import { serverFetch, serverGet } from '../../../_lib/server-api';
import { SearchFrame } from '../../../_search/SearchFrame';
import type { ReaderMe, TermsNow } from '../../../_search/types';

// 이용약관 · 개인정보처리방침의 지금 버전 (docs/검색.md 13b). 누구나
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '약관 · 검색' };

export default async function SearchTermsPage() {
  const [terms, me] = await Promise.all([
    serverGet<TermsNow>('/api/readers/terms', true),
    serverFetch<ReaderMe>('/api/readers/me'),
  ]);
  const shown = [
    ['이용약관', terms?.terms ?? null],
    ['개인정보처리방침', terms?.privacy ?? null],
  ] as const;
  return (
    <SearchFrame signedIn={me.status === 200}>
      {shown.map(([label, term]) => (
        <section className="search-terms" key={label} aria-label={label}>
          <h1>{label}</h1>
          {term ? (
            <>
              <small>
                버전 {term.version} ·{' '}
                {new Date(term.createdAt).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })}
              </small>
              <div className="search-term">{term.body}</div>
            </>
          ) : (
            <p className="rows-empty">아직 없어요</p>
          )}
        </section>
      ))}
    </SearchFrame>
  );
}
