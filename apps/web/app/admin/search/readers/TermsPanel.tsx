'use client';

import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { useTermsNow } from '../../../_search/live';
import { when } from '../../../_task/labels';
import { TERM_NAMES, type TermDraft, TermForm } from './TermForm';

// 약관 · 개인정보처리방침 (관리자): 지금 버전과 새 버전 쓰기. 둘 다 있어야 가입을 받는다
export function TermsPanel() {
  const now = useTermsNow();
  const action = useAction();
  const data = now.data;

  function add(draft: TermDraft) {
    void action.run(
      'term',
      () => api('POST', '/api/readers/terms', { ...draft, requestId: crypto.randomUUID() }),
      { done: `${TERM_NAMES[draft.kind]} 새 버전`, reload: now.reload },
    );
  }

  return (
    <section className="panel" aria-labelledby="terms-title">
      <div className="sec-title flat">
        <h2 id="terms-title">약관</h2>
      </div>
      {(now.error ?? action.problem) && <p className="error">{now.error ?? action.problem}</p>}
      {!data ? (
        !now.error && <p className="label-mono loading">불러오는 중…</p>
      ) : (
        <>
          <p className="note">
            {data.open ? '가입을 받는 중' : '약관 둘이 모두 있어야 가입을 받아요'} ·{' '}
            {(['terms', 'privacy'] as const)
              .map((k) => {
                const t = data[k];
                return t
                  ? `${TERM_NAMES[k]} 버전 ${t.version} (${when(t.createdAt)})`
                  : `${TERM_NAMES[k]} 없음`;
              })
              .join(' · ')}
          </p>
          <TermForm
            key={`${data.terms?.version ?? 0}-${data.privacy?.version ?? 0}`}
            now={data}
            busy={action.busy !== null}
            saved={action.done === 'term'}
            onSubmit={add}
          />
        </>
      )}
    </section>
  );
}
