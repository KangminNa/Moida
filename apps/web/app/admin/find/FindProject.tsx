'use client';

import { type FormEvent, useState } from 'react';
import type { ProjectList } from '../../_task/types';

/** 새 프로젝트를 고른 값 */
const NEW = 'new';

// 프로젝트로 정리하기의 칸 (2026-12-12): 새 프로젝트(이름은 찾은 말) 또는 보관하지 않은 프로젝트 하나
export function FindProject({
  q,
  why,
  projects,
  busy,
  onSubmit,
  onCancel,
}: {
  q: string;
  /** 에이전트가 정리를 권한 까닭 (없으면 관리자가 연 것) */
  why: string | null;
  projects: ProjectList['items'];
  busy: boolean;
  onSubmit: (projectId: string | null, name: string | null) => void;
  onCancel: () => void;
}) {
  const live = projects.filter((p) => !p.archivedAt);
  const [pick, setPick] = useState(NEW);
  const [name, setName] = useState(q.slice(0, 80));

  function submit(e: FormEvent) {
    e.preventDefault();
    if (pick === NEW) onSubmit(null, name.trim() || null);
    else onSubmit(pick, null);
  }

  return (
    <form className="find-file" onSubmit={submit}>
      <p className="find-file-head">{why ?? '이 찾기를 프로젝트에 모아요'}</p>
      <p className="note">
        찾은 것 · 출처는 문서로, 카드 그림은 같은 폴더에. 그 프로젝트의 Moda 대화로 이어 가요
      </p>
      <div className="find-file-row">
        <select
          className="input"
          aria-label="프로젝트"
          value={pick}
          onChange={(e) => setPick(e.target.value)}
          disabled={busy}
        >
          <option value={NEW}>새 프로젝트</option>
          {live.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {pick === NEW && (
          <input
            className="input"
            aria-label="새 프로젝트 이름"
            value={name}
            maxLength={80}
            onChange={(e) => setName(e.target.value)}
            disabled={busy}
          />
        )}
      </div>
      <div className="find-file-row">
        <button type="submit" className="cta" disabled={busy}>
          {busy ? '정리하는 중…' : '프로젝트로 정리'}
        </button>
        <button type="button" className="ghost" onClick={onCancel} disabled={busy}>
          그냥 찾기만
        </button>
      </div>
    </form>
  );
}
