'use client';

import { type FormEvent, useId, useRef, useState } from 'react';
import { ROOM_KIND_LABELS } from '../../_workshop/labels';
import type { Room } from '../../_workshop/types';

/** 칸의 길이 (서버 Room의 RULES와 같다) */
const NAME_MAX = 60;
const GOAL_MAX = 500;
const KINDS = Object.keys(ROOM_KIND_LABELS) as Room['kind'][];

/** 만들 때 보내는 본문 (POST /api/rooms) */
export type CreateRoomBody = {
  requestId: string;
  kind: Room['kind'];
  name: string;
  goal: string;
  projectId: string | null;
};

// 작업 만들기 (docs/작업장.md 12.8, W-D16): 종류는 만들 때 고르고 바꾸지 않는다 (버전의 모양이 다르다).
// 보낼 본문만 만들고 저장은 패널이 한다
export function RoomForm({
  projects,
  busy,
  problem,
  onSubmit,
  onClose,
}: {
  /** 고를 프로젝트 (보관하지 않은 것) */
  projects: readonly { id: string; name: string }[];
  busy: boolean;
  problem: string | null;
  onSubmit: (body: CreateRoomBody) => Promise<boolean>;
  onClose: () => void;
}) {
  const id = useId();
  const [kind, setKind] = useState<Room['kind']>('blog');
  const [name, setName] = useState('');
  const [goal, setGoal] = useState('');
  const [projectId, setProjectId] = useState('');
  const requestId = useRef<string | null>(null);

  function edit(apply: () => void) {
    requestId.current = null;
    apply();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    requestId.current ??= crypto.randomUUID();
    const made = await onSubmit({
      requestId: requestId.current,
      kind,
      name: name.trim(),
      goal: goal.trim(),
      projectId: projectId || null,
    });
    if (made) requestId.current = null;
  }

  return (
    <form className="panel stack" onSubmit={submit} aria-label="작업 만들기">
      <b>새 작업</b>
      <div className="field">
        <span>종류</span>
        <div className="row">
          {KINDS.map((k) => (
            <button
              key={k}
              type="button"
              className="chip"
              aria-pressed={kind === k}
              onClick={() => edit(() => setKind(k))}
            >
              {ROOM_KIND_LABELS[k]}
            </button>
          ))}
        </div>
        <small className="note">
          {kind === 'blog' ? '마크다운 글과 파일' : 'HTML 시안 · 그림 · 파일'}. 만든 뒤에는 바꾸지
          못해요
        </small>
      </div>
      <div className="field">
        <label htmlFor={`${id}-name`}>이름</label>
        <input
          id={`${id}-name`}
          className="input"
          value={name}
          required
          maxLength={NAME_MAX}
          placeholder="예: 12월 뉴스레터 글"
          onChange={(e) => edit(() => setName(e.target.value))}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-goal`}>목표</label>
        <textarea
          id={`${id}-goal`}
          className="input"
          rows={3}
          value={goal}
          maxLength={GOAL_MAX}
          placeholder="이 작업에서 만들 것"
          onChange={(e) => edit(() => setGoal(e.target.value))}
        />
      </div>
      {projects.length > 0 && (
        <div className="field">
          <label htmlFor={`${id}-project`}>프로젝트</label>
          <select
            id={`${id}-project`}
            className="input"
            value={projectId}
            onChange={(e) => edit(() => setProjectId(e.target.value))}
          >
            <option value="">고르지 않음</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <small className="note">프로젝트에 참여한 사람은 그 아래 작업에도 참여해요</small>
        </div>
      )}
      {problem && <p className="error">{problem}</p>}
      <div className="row">
        <button type="submit" className="cta" disabled={busy || !name.trim()}>
          {busy ? '만드는 중' : '만들기'}
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={onClose}>
          닫기
        </button>
      </div>
    </form>
  );
}
