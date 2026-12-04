'use client';

import { useState } from 'react';

/** 카드 종류 → 화면 이름 (서버 CARD_KIND, 결과물 output은 에이전트만) */
export const CARD_KINDS = [
  { key: 'event', name: '행사' },
  { key: 'place', name: '장소' },
  { key: 'policy', name: '정책' },
  { key: 'notice', name: '공지' },
  { key: 'fact', name: '사실' },
  { key: 'news', name: '뉴스' },
] as const;

export type CardDraft = {
  kind: string;
  category: string;
  title: string;
  line: string;
  url: string;
  sourceName: string;
  region?: string;
  startsOn?: string;
  endsOn?: string;
  visibility: string;
};

const EMPTY = { category: '', title: '', line: '', url: '', sourceName: '', region: '' };

// 카드 한 장 넣기: 보낼 본문만 만들고 저장은 패널이 한다. 사실 칸 · 주제는 에이전트의 save_card로
export function CardForm({
  busy,
  onSubmit,
}: {
  busy: boolean;
  onSubmit: (card: CardDraft) => void;
}) {
  const [kind, setKind] = useState<string>('event');
  const [text, setText] = useState(EMPTY);
  const [startsOn, setStartsOn] = useState('');
  const [endsOn, setEndsOn] = useState('');
  const [visibility, setVisibility] = useState('private');
  const set = (key: keyof typeof EMPTY) => (e: { target: { value: string } }) =>
    setText({ ...text, [key]: e.target.value });
  const ready = [text.category, text.title, text.line, text.url, text.sourceName].every((v) =>
    v.trim(),
  );

  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        onSubmit({
          kind,
          category: text.category.trim(),
          title: text.title.trim(),
          line: text.line.trim(),
          url: text.url.trim(),
          sourceName: text.sourceName.trim(),
          ...(text.region.trim() ? { region: text.region.trim() } : {}),
          ...(startsOn ? { startsOn } : {}),
          ...(endsOn ? { endsOn } : {}),
          visibility,
        });
      }}
    >
      <div className="row">
        <select aria-label="종류" value={kind} onChange={(e) => setKind(e.target.value)}>
          {CARD_KINDS.map((k) => (
            <option key={k.key} value={k.key}>
              {k.name}
            </option>
          ))}
        </select>
        <input
          aria-label="카테고리"
          maxLength={60}
          placeholder="카테고리 (예: 축제)"
          value={text.category}
          onChange={set('category')}
        />
        <input
          aria-label="지역 코드"
          maxLength={10}
          placeholder="지역 코드 (예: 11710)"
          value={text.region}
          onChange={set('region')}
        />
      </div>
      <input
        aria-label="제목"
        maxLength={400}
        placeholder="제목"
        value={text.title}
        onChange={set('title')}
      />
      <input
        aria-label="한 줄"
        maxLength={400}
        placeholder="한 줄 요약"
        value={text.line}
        onChange={set('line')}
      />
      <div className="row">
        <input
          aria-label="주소"
          type="url"
          maxLength={2000}
          placeholder="https://…"
          value={text.url}
          onChange={set('url')}
        />
        <input
          aria-label="출처 이름"
          maxLength={200}
          placeholder="출처 이름"
          value={text.sourceName}
          onChange={set('sourceName')}
        />
      </div>
      <div className="row">
        <input
          aria-label="시작일"
          type="date"
          value={startsOn}
          onChange={(e) => setStartsOn(e.target.value)}
        />
        <input
          aria-label="종료일"
          type="date"
          value={endsOn}
          onChange={(e) => setEndsOn(e.target.value)}
        />
        <select
          aria-label="공개 여부"
          value={visibility}
          onChange={(e) => setVisibility(e.target.value)}
        >
          <option value="private">비공개</option>
          <option value="public">공개</option>
        </select>
        <button type="submit" disabled={busy || !ready}>
          넣기
        </button>
      </div>
    </form>
  );
}
