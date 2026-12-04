'use client';

import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { useQuota } from '../../../_search/live';
import { type QuotaDraft, QuotaForm } from './QuotaForm';

const CONFLICT = '이미 바뀐 설정이에요. 최신 값을 다시 읽었어요';

// 횟수 설정 (관리자). 바꾸면 다음 검색부터 쓰인다
export function QuotaPanel() {
  const quota = useQuota();
  const action = useAction();

  function save(draft: QuotaDraft) {
    void action.run('quota', () => api('PUT', '/api/search/quota', draft), {
      done: '횟수 설정 저장',
      reload: quota.reload,
      conflict: CONFLICT,
    });
  }

  return (
    <section className="panel" aria-labelledby="quota-title">
      <div className="sec-title flat">
        <h2 id="quota-title">횟수</h2>
      </div>
      {(quota.error ?? action.problem) && <p className="error">{quota.error ?? action.problem}</p>}
      {quota.data ? (
        <QuotaForm
          key={quota.data.version}
          quota={quota.data}
          busy={action.busy !== null}
          saved={action.done === 'quota'}
          onSubmit={save}
        />
      ) : (
        !quota.error && <p className="label-mono loading">불러오는 중…</p>
      )}
    </section>
  );
}
