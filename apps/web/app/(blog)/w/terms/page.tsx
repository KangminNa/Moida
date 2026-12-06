import type { Metadata } from 'next';
import type { TermsNow } from '../../../_account/types';
import { serverGet } from '../../../_lib/server-api';
import { WorkFrame } from '../../../_workshop/WorkFrame';

// 이용약관 · 개인정보처리방침의 지금 버전 (docs/작업장.md 12.1, 2026-12-06 전에는 /search/terms). 누구나
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: '약관' };

export default async function TermsPage() {
  const terms = await serverGet<TermsNow>('/api/members/terms', true);
  const shown = [
    ['이용약관', terms?.terms ?? null],
    ['개인정보처리방침', terms?.privacy ?? null],
  ] as const;
  return (
    <WorkFrame>
      {shown.map(([label, term]) => (
        <section className="member-term-page" key={label} aria-label={label}>
          <h1>{label}</h1>
          {term ? (
            <>
              <small>
                버전 {term.version} ·{' '}
                {new Date(term.createdAt).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })}
              </small>
              <div className="member-term">{term.body}</div>
            </>
          ) : (
            <p className="rows-empty">아직 없어요</p>
          )}
        </section>
      ))}
    </WorkFrame>
  );
}
