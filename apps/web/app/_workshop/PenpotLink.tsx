'use client';

import { useState } from 'react';
import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';

// 디자인 작업을 Penpot에서 열기 (작업장 W2c, docs/작업장.md 13.7).
// GET은 읽기만이라 (GET 정리 G4) 먼저 맞추기(POST …/penpot/sync: 팀 · 초대)를 누르고, 끝나면 열기 링크가 나온다.
// 맞춘 뒤 바로 새 탭을 열면 팝업 막기에 걸려서 링크를 한 번 더 누른다. Penpot은 다른 사이트라 새 탭으로 (웹 UX U3)
export function PenpotLink({ roomId }: { roomId: string }) {
  const sync = useAction();
  const [ready, setReady] = useState(false);

  async function prepare() {
    const reply = await sync.run('sync', () => api('POST', `/api/rooms/${roomId}/penpot/sync`));
    if (reply?.ok) setReady(true);
  }

  if (ready)
    return (
      <a
        className="ghost"
        href={`/api/rooms/${roomId}/penpot`}
        target="_blank"
        rel="noopener noreferrer"
        // biome-ignore lint/a11y/noAutofocus: 맞추기 단추가 이 링크로 바뀐 자리라 초점을 이어 준다
        autoFocus
      >
        Penpot 열기 ↗
      </a>
    );
  return (
    <>
      <button type="button" className="ghost" onClick={prepare} disabled={sync.busy !== null}>
        {sync.busy ? 'Penpot 맞추는 중…' : 'Penpot로 열기'}
      </button>
      {sync.problem && <span className="error">{sync.problem}</span>}
    </>
  );
}
