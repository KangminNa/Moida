'use client';

import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { share, when } from '../_task/labels';
import { BriefForm } from './BriefForm';
import { BRIEF_SECTION_LABELS, BRIEF_SECTIONS, BY_LABELS } from './labels';
import { useBrief } from './live';
import type { BriefLine } from './types';

const CONFLICT = '이미 바뀐 줄이에요. 최신 기억을 다시 읽었어요';

// 작업 기억 (docs/작업장.md 14.1 W3a): 칸마다 끝내지 않은 줄. 에이전트는 일을 끝내기 전에 여기에 결정 · 버린 안을 적고,
// 다음 일은 이것을 받아 이어 간다. 관리자는 더하고 · 끝내고 · 에이전트의 끝낼 것 제안을 정한다. 회원은 보기만 (live=false)
export function BriefPanel({ roomId, live }: { roomId: string; live: boolean }) {
  const brief = useBrief(roomId, live);
  const add = useAction();
  const change = useAction();
  const b = brief.data;

  if (!b)
    return brief.error ? (
      <p className="error">{brief.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );

  function submit(line: { section: string; body: string }) {
    void add.run(
      'add',
      () => api('POST', `/api/rooms/${roomId}/brief`, { requestId: crypto.randomUUID(), ...line }),
      { done: '기억에 더함', reload: brief.reload },
    );
  }

  function end(line: BriefLine) {
    if (
      !window.confirm('이 줄을 끝낼까요? 끝낸 줄은 아래 "끝낸 줄"에 남고 다음 일에는 가지 않아요')
    )
      return;
    void change.run(
      line.id,
      () => api('POST', `/api/brief-lines/${line.id}/end`, { version: line.version }),
      { done: '줄 끝냄', reload: brief.reload, conflict: CONFLICT },
    );
  }

  function settle(line: BriefLine, accept: boolean) {
    void change.run(
      line.id,
      () => api('POST', `/api/brief-lines/${line.id}/proposal`, { version: line.version, accept }),
      { done: accept ? '제안대로 끝냄' : '제안 버림', reload: brief.reload, conflict: CONFLICT },
    );
  }

  const row = (l: BriefLine) => (
    <li key={l.id} className="list-cell">
      <div className="item-main">
        <span className="pre-wrap">{l.body}</span>
        <small>
          {BY_LABELS[l.byKind]} · {when(l.createdAt)}
          {l.endedAt && ` · 끝냄 ${when(l.endedAt)}`}
        </small>
        {l.proposedEnd && <p className="note">에이전트가 끝내자고 함: {l.proposedEnd}</p>}
      </div>
      {b.writable && !l.endedAt && (
        <div className="row">
          {l.proposedEnd ? (
            <>
              <button
                type="button"
                className="cta small"
                disabled={change.busy !== null}
                onClick={() => settle(l, true)}
              >
                승인
              </button>
              <button
                type="button"
                className="ghost"
                disabled={change.busy !== null}
                onClick={() => settle(l, false)}
              >
                반려
              </button>
            </>
          ) : (
            <button
              type="button"
              className="ghost"
              disabled={change.busy !== null}
              onClick={() => end(l)}
            >
              끝내기
            </button>
          )}
        </div>
      )}
    </li>
  );

  return (
    <section className="stack" aria-label="기억">
      <p className="note">
        에이전트가 이 작업의 일을 받을 때 함께 받는 기억이에요. 줄은 고치지 않고, 바뀌면 끝내고 새로
        써요 · {b.used.toLocaleString()}/{b.max.toLocaleString()}자 ({share(b.used, b.max)})
      </p>
      {b.lines.length === 0 && <p className="rows-empty">아직 기억 없음</p>}
      {BRIEF_SECTIONS.map((s) => {
        const lines = b.lines.filter((l) => l.section === s);
        if (lines.length === 0) return null;
        return (
          <div key={s} className="stack">
            <b>{BRIEF_SECTION_LABELS[s]}</b>
            <ul className="list">{lines.map(row)}</ul>
          </div>
        );
      })}
      {change.problem && <p className="error">{change.problem}</p>}
      {b.writable && (
        <BriefForm
          key={b.lines.length}
          left={b.max - b.used}
          busy={add.busy !== null}
          saved={add.done === 'add'}
          problem={add.problem}
          onSubmit={submit}
        />
      )}
      {b.ended.length > 0 && (
        <details>
          <summary className="note">끝낸 줄 {b.ended.length}개 (최근)</summary>
          <ul className="list">{b.ended.map(row)}</ul>
        </details>
      )}
    </section>
  );
}
