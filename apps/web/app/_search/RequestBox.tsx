'use client';

import { useState } from 'react';
import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import type { Requested } from './types';

// 자료가 모자란 검색 (docs/검색.md 13e): 리서처 에이전트가 자료를 모으고, 끝나면 다시 찾아 메일 한 통으로 보낸다.
// 찾지 못하면 "찾지 못했어요" 한 통이 가고 횟수는 줄지 않는다. 같은 질문을 다른 사람이 요청했으면 그 수집에 함께 탄다
export function RequestBox({ q }: { q: string }) {
  const [requestId] = useState(() => crypto.randomUUID());
  const [sent, setSent] = useState(false);
  const action = useAction();

  async function request() {
    const reply = await action.run('request', () =>
      api<Requested>('POST', '/api/search/requests', { requestId, q }),
    );
    if (reply?.ok) setSent(true);
  }

  if (sent)
    return (
      <p className="search-letter note" role="status">
        자료를 모으기 시작했어요. 정리되면 메일로 보내 드릴게요 (찾지 못하면 횟수는 줄지 않아요)
      </p>
    );
  return (
    <section className="search-letter" aria-label="글로 받기">
      <h2>아직 자료가 적어요</h2>
      <p className="note">자료를 더 모아 한 편의 글로 정리해 메일로 보내 드릴게요</p>
      <button className="cta" type="button" disabled={action.busy !== null} onClick={request}>
        모아서 메일로 받기
      </button>
      {action.problem && <p className="error">{action.problem}</p>}
    </section>
  );
}
