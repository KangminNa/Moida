'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '../_lib/client-api';
import { useEvery } from '../_lib/use-every';
import type { Write } from './types';

/** 글 일을 묻는 간격 (서버의 안내: 2초마다) */
const ASK_MS = 2000;

// 글을 쓰는 동안 (docs/검색.md 13b): 2초마다 글 일을 묻고, 끝나면 화면을 다시 그린다(같은 질문은 이번 주에 한 번만 센다).
// 실패면 까닭을 보이고 멈춘다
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
    <p className="label-mono loading" role="status">
      모은 자료로 글을 쓰는 중…
    </p>
  );
}
