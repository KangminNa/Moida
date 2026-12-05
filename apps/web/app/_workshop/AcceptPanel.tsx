'use client';

import { useState } from 'react';
import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { ROLE_LABELS } from './labels';
import type { JoinResult } from './types';

// 초대 받기 · 참여 청하기 (docs/작업장.md 5장, W-D11). 여는 것만으로는 바꾸지 않고 단추를 눌러야 한다.
// 초대는 받으면 바로 참여(관리자가 보낸 것이 승인)라 그 작업으로 옮긴다. 참여 링크는 청하기만 하고 관리자의 승인을 기다린다.
// 끝났거나 · 썼거나 · 다른 주소의 링크는 서버가 모두 같은 404로 답한다
export function AcceptPanel({ mode, token }: { mode: 'invite' | 'join'; token: string }) {
  const action = useAction();
  const [asked, setAsked] = useState<JoinResult | null>(null);

  async function go() {
    const reply = await action.run('accept', () =>
      api<JoinResult>('POST', mode === 'invite' ? '/api/w/invites/accept' : '/api/w/join', {
        token,
      }),
    );
    if (!reply?.ok) return;
    if (reply.data.state === 'active')
      location.replace(reply.data.roomId ? `/w/${reply.data.roomId}` : '/w');
    else setAsked(reply.data);
  }

  if (asked)
    return (
      <p className="note" role="status">
        {ROLE_LABELS[asked.role]} 권한으로 참여를 청했어요. 관리자가 승인하면{' '}
        <a href="/w">내 작업</a>에 보여요
      </p>
    );
  return (
    <div className="stack">
      <p>
        {mode === 'invite'
          ? '작업에 초대받았어요. 받으면 바로 참여해요'
          : '이 링크로 작업에 참여를 청해요. 관리자가 승인하면 참여해요'}
      </p>
      {action.problem && (
        <p className="error" role="alert">
          {action.problem}
        </p>
      )}
      <div className="row">
        <button type="button" className="cta" disabled={action.busy !== null} onClick={go}>
          {action.busy ? '보내는 중' : mode === 'invite' ? '초대 받기' : '참여 청하기'}
        </button>
      </div>
    </div>
  );
}
