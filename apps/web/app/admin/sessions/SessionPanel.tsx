'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useTeam } from '../../_account/team';
import { ago } from '../../_lib/time-ago';
import { LINE_ROLE, PARENT_KIND, SIGNAL_KIND, sessionSource } from '../../_session/labels';
import { useSessionLines, useSessionOutline } from '../../_session/live';
import type { SessionItem, SessionOutline } from '../../_session/types';
import { TakeLines, TakeOver } from '../chats/TakeOver';
import { SessionLinks } from './SessionLinks';
import { SessionNotes } from './SessionNotes';
import { SessionTurns } from './SessionTurns';

// 세션 하나 (S1f): 규칙 카드 · 부모와 하위 세션 · 목차 · 줄 200개씩. 처음 열면 이어 읽을 자리(마지막 compact 요약)부터.
// 정리본 줄만 보인다 (비밀값은 넣을 때 지웠다). 원본 내려받기 · 지우기는 없다
export function SessionPanel({ id, at = null }: { id: string; at?: number | null }) {
  const outline = useSessionOutline(id);
  // 대화의 "본 세션"에서 왔으면 그 줄부터 (C2)
  const [from, setFrom] = useState<number | 'resume'>(at ?? 'resume');
  const lines = useSessionLines(id, from);
  const head = outline.data?.session;
  const { ownerOf } = useTeam();
  const owner = head ? ownerOf(head.ownerId) : null;

  if (outline.data === null)
    return outline.error ? (
      <p className="error">{outline.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  if (!head) return null;
  const first = lines.data?.lines[0]?.seq;
  // 사람이 직접 쓴 세션만 이어 간다
  const resumable = head.origin !== 'moda' && head.parentKind !== 'subagent';

  return (
    <>
      <header className="page-head">
        <Link className="ghost small" href="/admin/sessions">
          세션 목록
        </Link>
        <h1>{head.title ?? head.card.firstAsk ?? '제목 없음'}</h1>
      </header>
      <SessionCard session={head} subs={outline.data.children} />
      <TakeLines from={{ sessionId: id }} />
      {!owner && head.tool === 'claude_code' && resumable && (
        <Link className="ghost small fit" href={`/admin?session=${id}`}>
          이어서 하기
        </Link>
      )}
      {owner && resumable && <TakeOver from={{ sessionId: id }} owner={owner} />}
      <SessionNotes id={id} onRead={setFrom} />
      <SessionTurns sessionId={id} turns={outline.data.turns} onRead={setFrom} />
      <SessionLinks related={outline.data.related} />
      {outline.data.marks.length > 0 && (
        <details className="session-marks">
          <summary>
            줄 목차 {outline.data.marks.length}
            {outline.data.more && '+'}
          </summary>
          <ul className="list">
            {outline.data.marks.map((m) => (
              <li key={m.seq}>
                <button type="button" className="item" onClick={() => setFrom(m.seq)}>
                  <span className="label-mono">{m.seq}</span>
                  <span className="item-main">
                    <small>
                      {m.role === 'signal' ? (SIGNAL_KIND[m.kind] ?? m.kind) : LINE_ROLE[m.role]}
                    </small>
                    <span>{m.text}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      <div className="row">
        <button type="button" className="ghost small" onClick={() => setFrom(1)}>
          처음부터
        </button>
        <button type="button" className="ghost small" onClick={() => setFrom('resume')}>
          이어 읽기 자리로
        </button>
        {first !== undefined && first > 1 && (
          <button
            type="button"
            className="ghost small"
            onClick={() => setFrom(Math.max(1, first - 200))}
          >
            앞 200줄
          </button>
        )}
      </div>
      {lines.error && <p className="error">{lines.error}</p>}
      {lines.data === null ? (
        !lines.error && <p className="label-mono loading">불러오는 중…</p>
      ) : lines.data.lines.length === 0 ? (
        <p className="rows-empty">정리본 줄 없음</p>
      ) : (
        <ol className="session-lines">
          {lines.data.lines.map((l) => (
            <li key={l.seq} className={`session-line ${l.role}`}>
              <span className="label-mono">
                {l.seq} ·{' '}
                {l.role === 'signal'
                  ? (SIGNAL_KIND[l.kind] ?? l.kind)
                  : l.role === 'tool' && l.tool
                    ? l.tool
                    : LINE_ROLE[l.role]}
                {l.cut && ' · 잘림'}
              </span>
              <p>{l.text}</p>
            </li>
          ))}
        </ol>
      )}
      {lines.data?.nextSeq && (
        <button
          type="button"
          className="ghost wide"
          onClick={() => setFrom(lines.data?.nextSeq ?? 1)}
        >
          다음 줄
        </button>
      )}
    </>
  );
}

function SessionCard({
  session: s,
  subs,
}: {
  session: SessionItem;
  subs: SessionOutline['children'];
}) {
  const { ownerOf } = useTeam();
  const owner = ownerOf(s.ownerId);
  const where = [s.cwd, s.branch].filter(Boolean).join(' · ');
  return (
    <div className="session-card">
      <p className="note">
        {owner && `${owner} · `}
        {sessionSource(s)}
        {s.lastAt && ` · ${ago(String(s.lastAt))}`} · 줄 {s.lineCount}
        {where && ` · ${where}`}
      </p>
      {s.card.lastAsk && <p>마지막 말: {s.card.lastAsk}</p>}
      {s.card.lastSummary && <p className="note">마지막 요약: {s.card.lastSummary}</p>}
      {s.card.filesChanged.length > 0 && (
        <p className="note">바꾼 파일: {s.card.filesChanged.join(', ')}</p>
      )}
      <div className="chips">
        {s.parentId && (
          <Link className="chip" href={`/admin/sessions/${s.parentId}`}>
            부모 세션
          </Link>
        )}
        {subs.map((c) => (
          <Link key={c.id} className="chip" href={`/admin/sessions/${c.id}`}>
            {PARENT_KIND[c.kind ?? ''] ?? '하위'} · {c.title ?? '제목 없음'}
          </Link>
        ))}
        {s.chatId && (
          <Link className="chip" href={`/admin?open=${s.chatId}&at=${s.chatId}`}>
            대화로
          </Link>
        )}
      </div>
    </div>
  );
}
