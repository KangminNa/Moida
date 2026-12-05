'use client';

import { type FormEvent, useId, useState } from 'react';
import type { Room, RoomDetail } from '../../../_workshop/types';

/** 고칠 칸 (PATCH /api/rooms/:id, version은 패널이 붙인다) */
export type RoomChanges = {
  name: string;
  goal: string;
  projectId: string | null;
  talkBudget: number | null;
  reviewFirst: boolean;
  reviewDaily: number;
  retro: boolean;
};

/** 회원 대화 예산의 위 (USD, 서버 Room.BUDGET_MAX) */
const BUDGET_MAX = 1000;

// 작업 고치기: 이름 · 목표 · 프로젝트 · 회원 대화의 한 달 예산(W3c, 비우면 닫힘) · 검토 먼저(W3e-2) · 끝내면 회고(W4a). 종류는 바꾸지 않는다 (W-D16). 저장은 패널이 한다
export function RoomEditForm({
  room,
  talk,
  review,
  retro,
  projects,
  busy,
  problem,
  onSubmit,
  onClose,
}: {
  room: Room;
  /** 회원 대화의 이번 달 예산 · 쓴 돈 (USD) */
  talk: RoomDetail['talk'];
  /** 검토 먼저: 켬 · 하루 수 · 오늘 수 */
  review: RoomDetail['review'];
  /** 끝내면 회고 에이전트가 템플릿 새 버전을 제안 (W4a) */
  retro: boolean;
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
  const [reviewFirst, setReviewFirst] = useState(review.on);
  const [reviewDaily, setReviewDaily] = useState(String(review.daily));
  const [retroOn, setRetroOn] = useState(retro);

  function submit(event: FormEvent) {
    event.preventDefault();
    const talkBudget = budget.trim() === '' ? null : Number(budget);
    void onSubmit({
      name: name.trim(),
      goal: goal.trim(),
      projectId: projectId || null,
      talkBudget,
      reviewFirst,
      reviewDaily: Number(reviewDaily),
      retro: retroOn,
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
      <div className="field">
        <label className="check">
          <input
            type="checkbox"
            checked={reviewFirst}
            onChange={(e) => setReviewFirst(e.target.checked)}
          />
          검토 먼저
        </label>
        <small>
          회원 · 에이전트가 버전을 저장하면 검토자 에이전트가 먼저 보고 제안 · 댓글과 판정을 남겨요.
          관리자 버전은 검토하지 않아요
        </small>
      </div>
      {reviewFirst && (
        <div className="field">
          <label htmlFor={`${id}-review-daily`}>하루 검토 수</label>
          <input
            id={`${id}-review-daily`}
            className="input"
            type="number"
            min={1}
            max={100}
            step={1}
            value={reviewDaily}
            onChange={(e) => setReviewDaily(e.target.value)}
          />
          <small>오늘 {review.today}개 · 넘으면 그날은 건너뛰어요</small>
        </div>
      )}
      <div className="field">
        <label className="check">
          <input type="checkbox" checked={retroOn} onChange={(e) => setRetroOn(e.target.checked)} />
          끝내면 회고
        </label>
        <small>
          작업을 처음 보관할 때 회고 에이전트가 고른 템플릿의 새 버전을 제안해요. 받기 전에는 바뀌지
          않아요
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
