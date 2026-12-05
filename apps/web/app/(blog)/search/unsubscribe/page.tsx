import type { Metadata } from 'next';
import { serverFetch } from '../../../_lib/server-api';
import { SearchFrame } from '../../../_search/SearchFrame';
import type { Unsubscribe } from '../../../_search/types';
import { UnsubscribePanel } from '../../../_search/UnsubscribePanel';

// 메일의 해지 링크 (docs/검색.md 13d). 로그인 없이, t(구독 id + 서명)로. 여는 것만으로는 바꾸지 않고 단추를 눌러야 그만둔다
// (메일 앱의 원클릭 해지는 서버 POST api/subscriptions/unsubscribe로 바로 간다)
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '구독 그만두기 · 검색', robots: { index: false } };

type Props = { searchParams: Promise<{ t?: string }> };

export default async function SearchUnsubscribePage({ searchParams }: Props) {
  const t = ((await searchParams).t ?? '').slice(0, 120);
  const found = t
    ? await serverFetch<Unsubscribe>(`/api/subscriptions/unsubscribe?t=${encodeURIComponent(t)}`)
    : null;
  return (
    <SearchFrame signedIn={false}>
      {found?.status === 200 && found.data ? (
        <UnsubscribePanel t={t} found={found.data} />
      ) : (
        <p className="error" role="alert">
          맞지 않는 해지 링크예요. 메일의 링크를 다시 눌러 주세요
        </p>
      )}
    </SearchFrame>
  );
}
