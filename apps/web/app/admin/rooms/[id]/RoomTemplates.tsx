'use client';

import Link from 'next/link';
import { useState } from 'react';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { TEMPLATE_KIND_LABELS } from '../../../_workshop/labels';
import { useRoomTemplates, useTemplates } from '../../../_workshop/live';
import type { Room } from '../../../_workshop/types';
import { TEMPLATES_HREF } from '../../menu';

// 작업이 고른 템플릿 (작업장 W4a, docs/작업장.md 15.1): 세 개까지. 고른 템플릿의 마지막 버전이 이 작업의 일에 실리고,
// 글 템플릿의 규칙은 글 버전마다 검사된다. 보관한 템플릿 · 버전 없는 템플릿 · 다른 프로젝트의 템플릿은 고르지 못한다
export function RoomTemplates({ room }: { room: Room }) {
  const picked = useRoomTemplates(room.id);
  const all = useTemplates();
  const save = useAction();
  const [chosen, setChosen] = useState<string[] | null>(null);
  const now = picked.data?.templates.map((t) => t.id) ?? [];
  const ids = chosen ?? now;
  const max = picked.data?.max ?? 3;
  const usable = (all.data?.templates ?? []).filter(
    (t) =>
      t.archivedAt === null &&
      t.lastN > 0 &&
      (t.projectId === null || t.projectId === room.projectId),
  );

  function toggle(id: string) {
    setChosen(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  }

  async function submit() {
    const reply = await save.run(
      'pick',
      () => api('PUT', `/api/rooms/${room.id}/templates`, { templateIds: ids }),
      { done: '템플릿 저장', reload: picked.reload },
    );
    if (reply?.ok) setChosen(null);
  }

  if (!picked.data || !all.data)
    return picked.error || all.error ? (
      <p className="error">{picked.error ?? all.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  const changed = chosen !== null && chosen.join() !== now.join();

  return (
    <section className="stack" aria-label="작업의 템플릿">
      <p className="note">
        {ids.length}/{max}개 골랐어요 · 고른 템플릿은 이 작업의 일에 실리고, 글 템플릿의 규칙은
        버전마다 검사해요
      </p>
      {usable.length === 0 ? (
        <p className="rows-empty">
          고를 템플릿 없음 · <Link href={TEMPLATES_HREF}>템플릿 만들기</Link>
        </p>
      ) : (
        <ul className="list" aria-label="고를 템플릿">
          {usable.map((t) => (
            <li key={t.id} className="list-cell">
              <label className="check">
                <input
                  type="checkbox"
                  checked={ids.includes(t.id)}
                  disabled={room.archived || (!ids.includes(t.id) && ids.length >= max)}
                  onChange={() => toggle(t.id)}
                />
                {t.name} <span className="pill">{TEMPLATE_KIND_LABELS[t.kind]}</span>{' '}
                <small>v{t.lastN}</small>
              </label>
            </li>
          ))}
        </ul>
      )}
      {save.problem && <p className="error">{save.problem}</p>}
      {!room.archived && (
        <div className="row">
          <button
            type="button"
            className="cta"
            disabled={!changed || save.busy !== null}
            onClick={() => void submit()}
          >
            {save.busy ? '저장 중' : '저장'}
          </button>
        </div>
      )}
    </section>
  );
}
