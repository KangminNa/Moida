'use client';

import { type FormEvent, useRef, useState } from 'react';
import { ROOM_KIND_LABELS } from '../../../_workshop/labels';
import type { BoardRoom } from '../../../_workshop/types';

/** 보낼 것 (POST api/rooms/:id/handoffs) */
export type WorkspaceHandoffBody = { requestId: string; itemVersionId: string; toRoomId: string };

// 작업공간에서 바로 넘기기 (콘솔 K2b, docs/작업장.md 19.4): 결과물의 마지막 버전 → 같은 프로젝트의 다른 작업 하나.
// 메모 · 새 작업 열기는 작업 화면의 넘김 탭에서 한다. 보낼 본문만 만들고 저장은 패널이 한다
export function WorkspaceHandoffForm({
  versionId,
  targets,
  busy,
  onSubmit,
}: {
  versionId: string;
  /** 받을 수 있는 작업 (같은 프로젝트, 이 작업 빼고) */
  targets: readonly BoardRoom[];
  busy: boolean;
  onSubmit: (body: WorkspaceHandoffBody) => Promise<boolean>;
}) {
  const [to, setTo] = useState(targets[0]?.id ?? '');
  const requestId = useRef<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!to) return;
    requestId.current ??= crypto.randomUUID();
    const done = await onSubmit({
      requestId: requestId.current,
      itemVersionId: versionId,
      toRoomId: to,
    });
    if (done) requestId.current = null;
  }

  if (targets.length === 0) return null;
  return (
    <form className="row ws-hand" onSubmit={submit}>
      <select
        className="input small"
        aria-label="넘길 작업"
        value={to}
        onChange={(e) => {
          requestId.current = null;
          setTo(e.target.value);
        }}
      >
        {targets.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name} · {ROOM_KIND_LABELS[r.kind]}
          </option>
        ))}
      </select>
      <button type="submit" className="small" disabled={busy}>
        넘기기
      </button>
    </form>
  );
}
