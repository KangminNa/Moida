'use client';

import { type FormEvent, useId, useRef, useState } from 'react';
import { ROOM_KIND_LABELS } from '../../_workshop/labels';
import type { Room } from '../../_workshop/types';

/** 칸의 길이 (서버 Room의 RULES와 같다) */
const NAME_MAX = 60;
const GOAL_MAX = 500;

/** 만들 때 보내는 본문 (POST /api/rooms) */
export type CreateRoomBody = {
  requestId: string;
  kind: Room['kind'];
  name: string;
  goal: string;
  projectId: string | null;
  siteId: string | null;
};

// 작업 만들기 (docs/작업장.md 12.8 · 17.5, W-D16): 종류는 목록의 종류 고르기에서 정해 오고 바꾸지 않는다 (버전의 모양이 다르다).
// 코드 작업은 저장소가 있는 프로젝트를 꼭 고르고, 브라우저 작업은 다룰 사이트를 고를 수 있다 (C). 보낼 본문만 만들고 저장은 패널이 한다
export function RoomForm({
  kind,
  fixedProjectId = null,
  projects,
  sites,
  busy,
  problem,
  onSubmit,
  onClose,
}: {
  /** 고른 종류 */
  kind: Room['kind'];
  /** 프로젝트 작업공간의 "+"(콘솔 K1): 이 프로젝트에 만들고 고르기를 보이지 않는다 */
  fixedProjectId?: string | null;
  /** 고를 프로젝트 (보관하지 않은 것). hasRepo: 저장소가 이어진 것 (코드 작업은 이것만) */
  projects: readonly { id: string; name: string; hasRepo: boolean }[];
  /** 브라우저 작업이 고를 사이트 (서버 브라우저가 꺼져 있으면 빈 목록) */
  sites: readonly { id: string; name: string }[];
  busy: boolean;
  problem: string | null;
  onSubmit: (body: CreateRoomBody) => Promise<boolean>;
  onClose: () => void;
}) {
  const id = useId();
  const [name, setName] = useState('');
  const [goal, setGoal] = useState('');
  const [projectId, setProjectId] = useState(fixedProjectId ?? '');
  const [siteId, setSiteId] = useState('');
  const choices = kind === 'code' ? projects.filter((p) => p.hasRepo) : projects;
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
      siteId: kind === 'browser' && siteId ? siteId : null,
    });
    if (made) requestId.current = null;
  }

  return (
    <form className="panel stack" onSubmit={submit} aria-label="작업 만들기">
      <b>새 {ROOM_KIND_LABELS[kind]} 작업</b>
      <div className="field">
        <label htmlFor={`${id}-name`}>이름</label>
        <input
          id={`${id}-name`}
          className="input"
          value={name}
          required
          maxLength={NAME_MAX}
          placeholder="예: 랜딩 페이지 시안"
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
      {kind === 'code' && !fixedProjectId && choices.length === 0 && (
        <p className="note">
          코드 작업은 저장소가 이어진 프로젝트에 만들어요. 그런 프로젝트가 아직 없어요
        </p>
      )}
      {!fixedProjectId && choices.length > 0 && (
        <div className="field">
          <label htmlFor={`${id}-project`}>프로젝트</label>
          <select
            id={`${id}-project`}
            className="input"
            value={projectId}
            required={kind === 'code'}
            onChange={(e) => edit(() => setProjectId(e.target.value))}
          >
            <option value="">{kind === 'code' ? '저장소 프로젝트 고르기' : '고르지 않음'}</option>
            {choices.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <small className="note">프로젝트에 참여한 사람은 그 아래 작업에도 참여해요</small>
        </div>
      )}
      {kind === 'browser' && sites.length > 0 && (
        <div className="field">
          <label htmlFor={`${id}-site`}>사이트</label>
          <select
            id={`${id}-site`}
            className="input"
            value={siteId}
            onChange={(e) => edit(() => setSiteId(e.target.value))}
          >
            <option value="">고르지 않음 (처음 대화의 이 화면 사이트)</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {problem && <p className="error">{problem}</p>}
      <div className="row">
        <button
          type="submit"
          className="cta"
          disabled={busy || !name.trim() || (kind === 'code' && !projectId)}
        >
          {busy ? '만드는 중' : '만들기'}
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={onClose}>
          닫기
        </button>
      </div>
    </form>
  );
}
