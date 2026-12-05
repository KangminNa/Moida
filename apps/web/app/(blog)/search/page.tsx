import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { serverFetch, serverPost } from '../../_lib/server-api';
import type { ApiError } from '../../_lib/types';
import { ArticleBody } from '../../_search/ArticleBody';
import { CardHits } from '../../_search/CardHits';
import { DotField } from '../../_search/DotField';
import { QuotaLine } from '../../_search/QuotaLine';
import { RequestBox } from '../../_search/RequestBox';
import { SearchBox, SearchFrame } from '../../_search/SearchFrame';
import { SearchHow, SearchLetterIntro, SearchPicks } from '../../_search/SearchIntro';
import { SubscribeBox } from '../../_search/SubscribeBox';
import type { ReaderMe, SearchResult } from '../../_search/types';
import { WritingWait } from '../../_search/WritingWait';

// 검색 첫 화면 · 결과 (docs/검색.md 13b). 첫 화면은 누구나, 검색은 가입한 사람 · 관리자만 (401이면 가입 화면으로, 돌아올 곳과 함께).
// 첫 화면은 E안(어두운 판 · 점 판 · 고르는 말 · 어떻게 찾나요 · 메일로 받기).
// 결과: 글(ready) · 쓰는 중(writing, 2초마다 묻기) · 글 없음(empty 자료 없음 · thin 자료 2장 이하 · limit 오늘 새 글 한도), 아래에 모은 자료.
// 다른 사이트의 링크로 연 /search?q=는 바로 찾지 않고 질문만 채워 둔다 (찾기를 눌러야 센다, GET 정리 G3).
// 같은 질문은 이번 주에 한 번만 센다. 자료가 모자라면 요청 글(13e), 가입한 사람은 이 검색을 메일로 구독(13d, 관리자는 횟수가 없어 구독 칸 없음)
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '검색' };

type Props = { searchParams: Promise<{ q?: string }> };

export default async function SearchPage({ searchParams }: Props) {
  const q = ((await searchParams).q ?? '').trim().slice(0, 200);
  if (!q) {
    const me = await serverFetch<ReaderMe>('/api/search/me');
    return (
      <SearchFrame signedIn={me.status === 200} wide>
        <section className="search-hero">
          <DotField />
          <h1>
            궁금한 걸 물으면
            <br />한 편의 글로 정리해 드려요
          </h1>
          <p>
            모아 둔 행사 · 여행 · 정책 · 날씨 카드에서 찾아 출처를 단 뉴스레터 글로 써요. 같은
            질문은 메일로도 받아 볼 수 있어요.
          </p>
          <SearchBox />
          <SearchPicks />
          <QuotaLine quota={me.status === 200 ? (me.data?.quota ?? null) : null} />
        </section>
        <SearchHow />
        <SearchLetterIntro />
      </SearchFrame>
    );
  }
  if ((await headers()).get('sec-fetch-site') === 'cross-site')
    return (
      <SearchFrame signedIn={(await serverFetch<ReaderMe>('/api/search/me')).status === 200}>
        <SearchBox q={q} />
        <p className="rows-empty">다른 사이트에서 연 질문이에요. 찾기를 누르면 찾아요</p>
      </SearchFrame>
    );
  const reply = await serverPost<SearchResult | ApiError>('/api/search', { q });
  if (reply.status === 401)
    redirect(`/search/join?return=${encodeURIComponent(`/search?q=${encodeURIComponent(q)}`)}`);
  if (reply.status !== 200 || !reply.data || !('key' in reply.data))
    return (
      <SearchFrame signedIn>
        <SearchBox q={q} />
        <p className="error" role="alert">
          {reply.data && 'message' in reply.data
            ? reply.data.message
            : '서버에 연결하지 못했어요. 잠시 뒤 다시 해 주세요'}
        </p>
      </SearchFrame>
    );
  const result = reply.data;
  const article = result.article;
  return (
    <SearchFrame signedIn>
      <SearchBox q={q} />
      <QuotaLine quota={result.quota} />
      {article?.status === 'ready' && article.article && <ArticleBody article={article.article} />}
      {article?.status === 'writing' && article.writeId && (
        <WritingWait writeId={article.writeId} />
      )}
      {article?.status === 'none' && (
        <p className="rows-empty">
          {article.reason === 'limit'
            ? '오늘 새 글을 더 쓰지 못해요. 모은 자료만 보여 드려요'
            : article.reason === 'thin'
              ? '자료가 조금뿐이라 글로 정리하지 않았어요'
              : '맞는 자료가 없어요. 다른 말로 찾아 보세요'}
        </p>
      )}
      {article?.canRequest && <RequestBox q={q} />}
      {result.quota && <SubscribeBox q={q} />}
      <CardHits title="모은 자료" cards={result.cards} queryId={result.queryId} />
      <CardHits title="함께 볼 자료" cards={result.related} queryId={result.queryId} />
    </SearchFrame>
  );
}
