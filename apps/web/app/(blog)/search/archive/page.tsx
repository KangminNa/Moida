import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { serverFetch } from '../../../_lib/server-api';
import { SearchFrame } from '../../../_search/SearchFrame';
import type { ArticleList } from '../../../_search/types';

// 지난 글 (docs/검색.md 13b): 20개씩, ?cursor=로 다음. 가입한 사람 · 관리자만
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '지난 글 · 검색' };

type Props = { searchParams: Promise<{ cursor?: string }> };

export default async function SearchArchivePage({ searchParams }: Props) {
  const cursor = (await searchParams).cursor;
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  const reply = await serverFetch<ArticleList>(`/api/articles${query}`);
  if (reply.status === 401) redirect('/search/join?return=%2Fsearch%2Farchive');
  const list = reply.status === 200 ? reply.data : null;
  return (
    <SearchFrame signedIn>
      <h1>지난 글</h1>
      {!list && <p className="error">지난 글을 읽지 못했어요. 잠시 뒤 다시 해 주세요</p>}
      {list?.items.length === 0 && <p className="rows-empty">아직 글이 없어요</p>}
      <ul className="search-archive">
        {list?.items.map((a) => (
          <li key={a.id}>
            <a href={`/search/a/${a.id}`}>
              <strong>{a.title || a.key}</strong>
              <span>{a.lead}</span>
              <small>
                {a.category} ·{' '}
                {new Date(a.createdAt).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })}
              </small>
            </a>
          </li>
        ))}
      </ul>
      {list?.next && (
        <a className="ghost" href={`/search/archive?cursor=${encodeURIComponent(list.next)}`}>
          더 보기
        </a>
      )}
    </SearchFrame>
  );
}
