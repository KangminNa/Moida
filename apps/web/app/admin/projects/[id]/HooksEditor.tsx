'use client';

import { type FormEvent, useId, useState } from 'react';
import type { HookPoints } from '../../../_task/types';
import { SaveButton } from '../../../_ui/SaveButton';

const EXAMPLE = `{
  "on_start": { "note": "공개 API 모양은 바꾸지 않는다", "run": ["make db"] },
  "before_tool": [{ "tool": "merge_*", "action": "ask", "reason": "머지는 사람이" }],
  "after_change": ["pnpm format"],
  "before_finish": ["pnpm test"]
}`;

/** 빈 지점은 빼고 보인다 (저장소의 .moida/hooks.json과 같은 모양) */
function textOf(points: HookPoints | null): string {
  if (!points) return '';
  const out: Record<string, unknown> = {};
  const { note, run } = points.on_start;
  if (note || run.length > 0)
    out.on_start = { ...(note ? { note } : {}), ...(run.length ? { run } : {}) };
  for (const key of ['before_tool', 'after_change', 'before_finish'] as const)
    if (points[key].length > 0) out[key] = points[key];
  return Object.keys(out).length === 0 ? '' : JSON.stringify(out, null, 2);
}

// 훅 한 벌 고치기 (docs/운영.md D28 · 13.5 P5): 저장소 파일과 같은 JSON을 그대로 쓴다. 모양 검사는 서버가 한다 (어긋나면 422 문구)
export function HooksEditor({
  points,
  busy,
  saved,
  problem,
  onSubmit,
}: {
  points: HookPoints | null;
  busy: boolean;
  saved: boolean;
  problem: string | null;
  onSubmit: (hooks: Record<string, unknown>) => void;
}) {
  const id = useId();
  const [text, setText] = useState(() => textOf(points));
  const [parseError, setParseError] = useState<string | null>(null);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (text.trim() === '') return onSubmit({});
    try {
      const value = JSON.parse(text) as unknown;
      if (typeof value !== 'object' || value === null || Array.isArray(value))
        return setParseError('{ } 객체로 적어 주세요');
      setParseError(null);
      onSubmit(value as Record<string, unknown>);
    } catch {
      setParseError('JSON 모양이 아니에요');
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <div className="field">
        <label htmlFor={id}>훅 (JSON)</label>
        <textarea
          id={id}
          className="input mono"
          rows={10}
          value={text}
          placeholder={EXAMPLE}
          onChange={(e) => setText(e.target.value)}
        />
        <small className="note">
          지점은 on_start · before_tool · after_change · before_finish. 명령은 한 줄 300자 ·
          지점마다 8개, 규칙은 20개까지. 비우고 저장하면 모두 지워요
        </small>
      </div>
      {(parseError ?? problem) && <p className="error">{parseError ?? problem}</p>}
      <div className="row">
        <SaveButton busy={busy} saved={saved} />
      </div>
    </form>
  );
}
