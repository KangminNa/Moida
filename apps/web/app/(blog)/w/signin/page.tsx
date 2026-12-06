import type { Metadata } from 'next';
import type { TermsNow } from '../../../_account/types';
import { safeReturnPath } from '../../../_lib/return-path';
import { serverGet } from '../../../_lib/server-api';
import { JoinPanel } from '../../../_workshop/JoinPanel';
import { WorkFrame } from '../../../_workshop/WorkFrame';

// 회원 가입 · 로그인 (docs/작업장.md 12.1, 2026-12-06 전에는 /search/join). 약관 둘이 모두 있어야 가입을 받는다.
// 끝나면 ?return=(이 사이트 안만)으로. 초대 · 참여 링크 · Penpot 로그인(OIDC)이 여기로 보낸다
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '가입 · 로그인', robots: { index: false } };

type Props = { searchParams: Promise<{ return?: string }> };

export default async function SignInPage({ searchParams }: Props) {
  const back = safeReturnPath((await searchParams).return, '/w');
  const terms = await serverGet<TermsNow>('/api/members/terms', true);
  return (
    <WorkFrame signedIn={false}>
      <section className="panel-card member-card" aria-label="가입 · 로그인">
        <h1>가입 · 로그인</h1>
        {terms?.open ? (
          <JoinPanel terms={terms} back={back} />
        ) : (
          <p className="member-hint">아직 가입을 받지 않아요</p>
        )}
      </section>
    </WorkFrame>
  );
}
