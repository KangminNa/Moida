'use client';

import { type FormEvent, useState } from 'react';
import { SaveButton } from '../_ui/SaveButton';
import { BRIEF_SECTION_LABELS, BRIEF_SECTIONS } from './labels';
import type { BriefLine } from './types';

/** 한 줄 길이 (서버 BriefLine.BODY_MAX) */
const BODY_MAX = 300;

/** 관리자가 기억에 한 줄 더하기 (W3a): 칸 · 글. 보내면 패널이 key로 새로 만든다 */
export function BriefForm({
  left,
  busy,
  saved,
  problem,
  onSubmit,
}: {
  /** 작업에 남은 글자 수 (6000자 한도) */
  left: number;
  busy: boolean;
  saved: boolean;
  problem: string | null;
  onSubmit: (line: { section: BriefLine['section']; body: string }) => void;
}) {
  const [section, setSection] = useState<BriefLine['section']>('decision');
  const [body, setBody] = useState('');
  const text = body.trim();

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit({ section, body: text });
  }

  return (
    <form className="stack" onSubmit={submit} aria-label="기억에 더하기">
      <div className="row">
        <select
          className="input"
          value={section}
          aria-label="칸"
          onChange={(e) => setSection(e.target.value as BriefLine['section'])}
        >
          {BRIEF_SECTIONS.map((s) => (
            <option key={s} value={s}>
              {BRIEF_SECTION_LABELS[s]}
            </option>
          ))}
        </select>
        <input
          className="input grow"
          value={body}
          maxLength={BODY_MAX}
          placeholder="한 줄로 (300자까지)"
          aria-label="줄"
          onChange={(e) => setBody(e.target.value)}
        />
        <SaveButton
          busy={busy}
          saved={saved}
          label="더하기"
          disabled={text === '' || text.length > left}
        />
      </div>
      {text.length > left && (
        <p className="error">작업의 기억이 가득 찼어요. 낡은 줄을 먼저 끝내요</p>
      )}
      {problem && <p className="error">{problem}</p>}
    </form>
  );
}
