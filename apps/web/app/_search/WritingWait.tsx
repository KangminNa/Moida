'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '../_lib/client-api';
import { useEvery } from '../_lib/use-every';
import type { Write } from './types';

/** 글 일을 묻는 간격 (서버의 안내: 2초마다) */
const ASK_MS = 2000;

// 글을 쓰는 동안 (docs/검색.md 13b): 2초마다 글 일을 묻고, 끝나면 화면을 다시 그린다(같은 질문은 이번 주에 한 번만 센다).
// 실패면 까닭을 보이고 멈춘다. 단계 중 앞의 넷은 서버가 검색할 때 이미 끝낸 규칙 단계라 끝남으로, 글 쓰기만 도는 중으로 보인다
const DONE = ['질문 읽기', '카드 찾기', '관련 붙이기', '점수 매기기'] as const;

export function WritingWait({ writeId }: { writeId: string }) {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  useEvery(
    ASK_MS,
    async () => {
      const reply = await api<Write>('GET', `/api/search/writes/${writeId}`);
      if (!reply.ok) return;
      if (reply.data.status === 'done') router.refresh();
      if (reply.data.status === 'failed') setFailed(true);
    },
    !failed,
  );
  return failed ? (
    <p className="error" role="alert">
      글을 쓰지 못했어요. 잠시 뒤 다시 검색해 주세요 (횟수는 줄지 않아요)
    </p>
  ) : (
    <ol className="search-stages" role="status" aria-label="글을 쓰는 단계">
      {DONE.map((s) => (
        <li key={s} className="done">
          {s}
        </li>
      ))}
      <li className="loading" aria-current="step">
        글 쓰기 · 모은 카드로 쓰는 중…
      </li>
    </ol>
  );
}
