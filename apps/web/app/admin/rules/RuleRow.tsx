'use client';

import Link from 'next/link';
import { useState } from 'react';
import { api } from '../../_lib/client-api';
import type { Action } from '../../_lib/use-action';
import type { SessionRule, SessionRules } from '../../_session/types';
import { SaveButton } from '../../_ui/SaveButton';

/** 규칙 하나: 글 · 어디에 붙는지 · 몇 번 말했는지 · 근거 · 고치기와 켜고 끄기 */
export function RuleRow({
  rule,
  action,
  reload,
}: {
  rule: SessionRule;
  action: Action;
  reload: () => unknown;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const on = rule.state === 'active';
  const send = (body: { rule: string } | { on: boolean }, done: string) =>
    action.run(
      rule.id,
      () =>
        api<SessionRules>('PATCH', `/api/session-rules/${rule.id}`, {
          requestId: crypto.randomUUID(),
          version: rule.version,
          ...body,
        }),
      { done, reload, conflict: '그사이 바뀌었어요. 다시 확인해 주세요' },
    );
  const busy = action.busy === rule.id;

  return (
    <li className="rule">
      {draft === null ? (
        <p className="rule-text">{rule.rule}</p>
      ) : (
        <form
          className="rule-edit"
          onSubmit={async (e) => {
            e.preventDefault();
            const reply = await send({ rule: draft }, '고쳤어요');
            if (reply?.ok) setDraft(null);
          }}
        >
          <input
            aria-label="규칙 글"
            value={draft}
            maxLength={200}
            required
            onChange={(e) => setDraft(e.target.value)}
          />
          <SaveButton busy={busy} saved={false} disabled={draft.trim() === ''} />
          <button type="button" className="ghost" onClick={() => setDraft(null)}>
            취소
          </button>
        </form>
      )}
      <p className="note rule-where">
        <span className="pill">{rule.place ?? '모든 일'}</span>
        {rule.team && <span className="pill">팀</span>}
        {rule.byPerson && <span className="pill">직접 고침</span>}
        <span>대화 {rule.talks}개에서 말함</span>
        {rule.broken > 0 && <span className="rule-broken">켜진 뒤 {rule.broken}번 다시 말함</span>}
      </p>
      {rule.proofs.length > 0 && (
        <details className="rule-proofs">
          <summary>근거</summary>
          <ul>
            {rule.proofs.map((p) => (
              <li key={`${p.sessionId}:${p.at}`}>
                <Link href={`/admin/sessions/${p.sessionId}${p.line ? `?from=${p.line}` : ''}`}>
                  {p.said}
                </Link>
                <time className="note" dateTime={p.at}>
                  {p.at.slice(0, 10)}
                </time>
              </li>
            ))}
          </ul>
        </details>
      )}
      {rule.editable && draft === null && (
        <div className="rule-acts">
          <button type="button" className="chip" onClick={() => setDraft(rule.rule)}>
            고치기
          </button>
          <button
            type="button"
            className="chip"
            disabled={busy}
            onClick={() => void send({ on: !on }, on ? '껐어요' : '켰어요')}
          >
            {on ? '끄기' : '켜기'}
          </button>
          {rule.state === 'candidate' && (
            <button
              type="button"
              className="chip"
              disabled={busy}
              onClick={() => void send({ on: false }, '껐어요')}
            >
              끄기
            </button>
          )}
        </div>
      )}
    </li>
  );
}
