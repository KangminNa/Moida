'use client';

import { type FormEvent, useId, useState } from 'react';
import type { Room, RoomDetail } from '../../../_workshop/types';

/** 고칠 칸 (PATCH /api/rooms/:id, version은 패널이 붙인다) */
export type RoomChanges = {
  name: string;
  goal: string;
  projectId: string | null;
  talkBudget: number | null;
};

/** 회원 대화 예산의 위 (USD, 서버 Room.BUDGET_MAX) */
const BUDGET_MAX = 1000;

// 작업 고치기: 이름 · 목표 · 프로젝트 · 회원 대화의 한 달 예산(W3c, 비우면 닫힘). 종류는 바꾸지 않는다 (W-D16). 저장은 패널이 한다
export function RoomEditForm({
  room,
  talk,
  projects,
  busy,
  problem,
  onSubmit,
  onClose,
}: {
  room: Room;
  /** 회원 대화의 이번 달 예산 · 쓴 돈 (USD) */
  talk: RoomDetail['talk'];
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
  const [budget, setBudget] = useState(talk.budget === null ? '' : String(talk.budget));

  function submit(event: FormEvent) {
    event.preventDefault();
    const talkBudget = budget.trim() === '' ? null : Number(budget);
    void onSubmit({
      name: name.trim(),
      goal: goal.trim(),
      projectId: projectId || null,
      talkBudget,
    });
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
      <div className="field">
        <label htmlFor={`${id}-budget`}>회원 대화 예산 (USD, 한 달)</label>
        <input
          id={`${id}-budget`}
          className="input"
          type="number"
          min={0.01}
          max={BUDGET_MAX}
          step={0.01}
          value={budget}
          placeholder="비우면 닫힘"
          onChange={(e) => setBudget(e.target.value)}
        />
        <small>
          대화 권한의 회원이 Moda 에이전트와 말해요. API 키로 로그인한 엔진으로만 돌아요 · 이번 달(
          {talk.month}) ${talk.spent.toFixed(2)} 씀
        </small>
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
