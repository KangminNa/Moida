'use client';

import { useState } from 'react';

const BODY_MAX = 300;

/** 관리자가 쓰는 교훈 한 줄 (스킬 고르기 · 글). 보내면 칸을 비운다 */
export function LessonForm({
  skills,
  busy,
  onSubmit,
}: {
  skills: readonly string[];
  busy: boolean;
  onSubmit: (body: { skill: string; body: string }) => void;
}) {
  const [skill, setSkill] = useState('');
  const [body, setBody] = useState('');
  const picked = skill || skills[0] || '';
  const text = body.trim();

  return (
    <form
      className="row"
      onSubmit={(e) => {
        e.preventDefault();
        if (!picked || !text) return;
        onSubmit({ skill: picked, body: text });
        setBody('');
      }}
    >
      <select
        className="input"
        aria-label="스킬"
        value={picked}
        onChange={(e) => setSkill(e.target.value)}
      >
        {skills.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
      <input
        className="input"
        aria-label="교훈"
        placeholder={`언제 무엇을 하는지 한 줄 (${BODY_MAX}자)`}
        maxLength={BODY_MAX}
        value={body}
        onChange={(e) => setBody(e.target.value)}
      />
      <button type="submit" className="cta" disabled={busy || !picked || !text}>
        추가
      </button>
    </form>
  );
}
