import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { serverFetch } from '../../../../_lib/server-api';
import { ArticleBody } from '../../../../_search/ArticleBody';
import { SearchFrame } from '../../../../_search/SearchFrame';
import type { Article } from '../../../../_search/types';

// 지난 글 하나 (docs/검색.md 13b). 가입한 사람 · 관리자만 (401이면 가입 화면으로)
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '글 · 검색' };

type Props = { params: Promise<{ id: string }> };

export default async function SearchArticlePage({ params }: Props) {
  const { id } = await params;
  const reply = await serverFetch<Article>(`/api/articles/${encodeURIComponent(id)}`);
  if (reply.status === 401)
    redirect(`/search/join?return=${encodeURIComponent(`/search/a/${id}`)}`);
  if (reply.status !== 200 || !reply.data) notFound();
  return (
    <SearchFrame signedIn>
      <ArticleBody article={reply.data} />
      <p>
        <a href="/search/archive">지난 글 모두 보기</a>
      </p>
    </SearchFrame>
  );
}
