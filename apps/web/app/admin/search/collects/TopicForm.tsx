'use client';

import { useState } from 'react';

// 주제 칸 더하기: 카테고리 · 지역(행정구역 코드, 비우면 전국). 더한 칸은 바로 매일 모은다
export function TopicForm({
  busy,
  onSubmit,
}: {
  busy: boolean;
  onSubmit: (draft: { category: string; region: string }) => void;
}) {
  const [category, setCategory] = useState('');
  const [region, setRegion] = useState('');

  function submit(event: React.FormEvent) {
    event.preventDefault();
    onSubmit({ category, region });
  }

  return (
    <form className="form" onSubmit={submit}>
      <div className="row">
        <input
          className="input"
          aria-label="카테고리"
          placeholder="카테고리 (예: 축제)"
          maxLength={30}
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          required
        />
        <input
          className="input"
          aria-label="지역 코드"
          placeholder="지역 코드 (비우면 전국)"
          inputMode="numeric"
          pattern="[0-9]{2,10}"
          maxLength={10}
          value={region}
          onChange={(e) => setRegion(e.target.value)}
        />
        <button className="cta" type="submit" disabled={busy}>
          칸 더하기
        </button>
      </div>
    </form>
  );
}
