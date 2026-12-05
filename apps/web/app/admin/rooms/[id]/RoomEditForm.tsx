'use client';

import { type FormEvent, useId, useState } from 'react';
import type { Room } from '../../../_workshop/types';

/** 고칠 칸 (PATCH /api/rooms/:id, version은 패널이 붙인다) */
export type RoomChanges = { name: string; goal: string; projectId: string | null };

// 작업 고치기: 이름 · 목표 · 프로젝트. 종류는 바꾸지 않는다 (W-D16). 저장은 패널이 한다
export function RoomEditForm({
  room,
  projects,
  busy,
  problem,
  onSubmit,
  onClose,
}: {
  room: Room;
  projects: readonly { id: string; name: string }[];
  busy: boolean;
  problem: string | null;
  onSubmit: (changes: RoomChanges) => Promise<boolean>;
  onClose: () => void;
}) {
  const id = useId();
  const [name, setName] = useState(room.name);
  const [goal, setGoal] = useState(room.goal);
  const [projectId, setProjectId] = useState(room.projectId ?? '');

  function submit(event: FormEvent) {
    event.preventDefault();
    void onSubmit({ name: name.trim(), goal: goal.trim(), projectId: projectId || null });
  }

  return (
    <form className="panel stack" onSubmit={submit} aria-label="작업 편집">
      <div className="field">
        <label htmlFor={`${id}-name`}>이름</label>
        <input
          id={`${id}-name`}
          className="input"
          value={name}
          required
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-goal`}>목표</label>
        <textarea
          id={`${id}-goal`}
          className="input"
          rows={3}
          value={goal}
          maxLength={500}
          onChange={(e) => setGoal(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-project`}>프로젝트</label>
        <select
          id={`${id}-project`}
          className="input"
          value={projectId}
          onChange={(e) => setProjectId(e.target.value)}
        >
          <option value="">고르지 않음</option>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      {problem && <p className="error">{problem}</p>}
      <div className="row">
        <button type="submit" className="cta" disabled={busy || !name.trim()}>
          {busy ? '저장 중' : '저장'}
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={onClose}>
          닫기
        </button>
      </div>
    </form>
  );
}
