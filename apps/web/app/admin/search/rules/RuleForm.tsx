'use client';

import { useState } from 'react';

/** 규칙 종류 → 화면 이름과 값 칸의 안내 (서버 RuleValues) */
export const RULE_KINDS = [
  { key: 'synonym', name: '같은 말', hint: '같이 찾을 낱말 (쉼표로)' },
  { key: 'region', name: '지역', hint: '지역 코드 (예: 11710)' },
  { key: 'when', name: '날짜 표현', hint: '' },
  { key: 'category', name: '카테고리', hint: '카테고리 이름' },
  { key: 'stop', name: '버릴 말', hint: '' },
  { key: 'relate', name: '관련 붙이기', hint: '더 볼 카테고리 (쉼표로)' },
] as const;

/** 날짜 표현의 기간 (서버 RuleValues.SPANS) */
const SPANS = [
  { key: 'today', name: '오늘' },
  { key: 'tomorrow', name: '내일' },
  { key: 'this_weekend', name: '이번 주말' },
  { key: 'next_weekend', name: '다음 주말' },
  { key: 'this_week', name: '이번 주' },
  { key: 'next_week', name: '다음 주' },
  { key: 'this_month', name: '이번 달' },
  { key: 'next_month', name: '다음 달' },
];

export type RuleDraft = { kind: string; term: string; value: Record<string, unknown> };

const list = (text: string) =>
  text
    .split(',')
    .map((w) => w.trim())
    .filter((w) => w.length > 0);

/** 종류마다 값 칸을 서버가 받는 모양으로 */
function ruleValue(kind: string, text: string, span: string): Record<string, unknown> {
  if (kind === 'synonym') return { words: list(text) };
  if (kind === 'region') return { code: text.trim() };
  if (kind === 'when') return { span };
  if (kind === 'category') return { category: text.trim() };
  if (kind === 'relate') return { categories: list(text) };
  return {};
}

// 규칙 한 줄 쓰기: 종류 · 낱말 · 값. 보낼 본문만 만들고 저장은 패널이 한다
export function RuleForm({
  busy,
  onSubmit,
}: {
  busy: boolean;
  onSubmit: (rule: RuleDraft) => void;
}) {
  const [kind, setKind] = useState<string>('synonym');
  const [term, setTerm] = useState('');
  const [text, setText] = useState('');
  const [span, setSpan] = useState('this_weekend');
  const hint = RULE_KINDS.find((k) => k.key === kind)?.hint ?? '';
  const ready = term.trim() && (hint === '' || text.trim());

  return (
    <form
      className="row"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onSubmit({ kind, term: term.trim(), value: ruleValue(kind, text, span) });
      }}
    >
      <select aria-label="종류" value={kind} onChange={(e) => setKind(e.target.value)}>
        {RULE_KINDS.map((k) => (
          <option key={k.key} value={k.key}>
            {k.name}
          </option>
        ))}
      </select>
      <input
        aria-label="낱말"
        maxLength={120}
        placeholder="질문의 낱말 (예: 페스티벌)"
        value={term}
        onChange={(e) => setTerm(e.target.value)}
      />
      {kind === 'when' ? (
        <select aria-label="기간" value={span} onChange={(e) => setSpan(e.target.value)}>
          {SPANS.map((s) => (
            <option key={s.key} value={s.key}>
              {s.name}
            </option>
          ))}
        </select>
      ) : (
        hint && (
          <input
            aria-label="값"
            maxLength={300}
            placeholder={hint}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        )
      )}
      <button type="submit" disabled={busy || !ready}>
        더하기
      </button>
    </form>
  );
}
