'use client';

import { type FormEvent, useState } from 'react';
import type { AppFeature } from '../../../_hub/types';
import { type FeatureText, noteLines } from './note-words';

/** 서버의 한도 (AppFeature.STEPS_MAX · TEXT_MAX) */
const STEPS_MAX = 8;
const TEXT_MAX = 200;

/** 기능 카드 고치기. onSave는 저장했으면 true */
export function FeatureForm({
  feature,
  busy,
  onSave,
  onClose,
}: {
  feature: AppFeature;
  busy: boolean;
  onSave: (text: FeatureText, revision: number) => Promise<boolean>;
  onClose: () => void;
}) {
  const [when, setWhen] = useState(feature.when);
  const [text, setText] = useState(feature.steps.join('\n'));
  const [done, setDone] = useState(feature.done);
  // 고치기 시작한 버전. 그사이 바뀌어 거절되면 지금 버전을 바탕으로 다시 저장한다
  const [base, setBase] = useState<number | null>(feature.revision);
  const steps = noteLines(text);
  const over = steps.length > STEPS_MAX || steps.some((step) => step.length > TEXT_MAX);
  const empty = !when.trim() || !done.trim() || steps.length === 0;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await onSave(
      { when: when.trim(), steps, done: done.trim() },
      base ?? feature.revision,
    );
    if (saved) onClose();
    else setBase(null);
  };
  return (
    <form className="note-form" onSubmit={submit}>
      <label className="note" htmlFor="feature-when">
        언제 쓰나
      </label>
      <textarea
        id="feature-when"
        className="input"
        rows={2}
        maxLength={TEXT_MAX}
        value={when}
        onChange={(event) => setWhen(event.target.value)}
      />
      <label className="note" htmlFor="feature-steps">
        하는 법 · 한 줄에 하나씩 {STEPS_MAX}단계까지
      </label>
      <textarea
        id="feature-steps"
        className="input"
        rows={Math.min(STEPS_MAX, Math.max(4, steps.length + 1))}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <label className="note" htmlFor="feature-done">
        끝난 모습
      </label>
      <textarea
        id="feature-done"
        className="input"
        rows={2}
        maxLength={TEXT_MAX}
        value={done}
        onChange={(event) => setDone(event.target.value)}
      />
      <div className="row">
        <span className={over ? 'error' : 'note'}>
          {over
            ? `${STEPS_MAX}단계 · 한 줄 ${TEXT_MAX}자까지 적을 수 있어요`
            : `${steps.length}단계`}
        </span>
        <button type="button" className="ghost small" onClick={onClose}>
          취소
        </button>
        <button type="submit" className="cta small fit" disabled={busy || over || empty}>
          저장하고 고정
        </button>
      </div>
    </form>
  );
}
