'use client';

import Link from 'next/link';
import { useRef } from 'react';
import { useDevices } from '../../_account/live';
import { useTeam } from '../../_account/team';
import { ago } from '../../_lib/time-ago';
import { SESSION_FILTERS, SIGNAL_KIND, sessionSource, TARGET_QUERY } from '../../_session/labels';
import { useSessionList } from '../../_session/live';
import type { SessionItem } from '../../_session/types';

const HREF = '/admin/sessions';

/** 주소의 거르기를 쿼리 글로 (빈 값은 뺀다) */
function queryOf(values: Record<string, string | null>): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(values)) if (v) params.set(k, v);
  return params.toString();
}

/** 이 거르기의 목록 주소 */
function hrefOf(values: Record<string, string | null>): string {
  const query = queryOf(values);
  return query ? `${HREF}?${query}` : HREF;
}

// 세션 목록 (S1f): 찾기 · 도구 칩 · 기기, 30개씩 더 보기. 줄을 누르면 상세(/admin/sessions/<id>).
// 보기만 한다: 원본 내려받기 · 지우기는 없다 (원본은 백업 zip에)
export function SessionsPanel({
  q,
  tool,
  origin,
  device,
}: {
  q: string;
  tool: string | null;
  origin: string | null;
  device: string | null;
}) {
  const pages = useRef(1);
  // "file:a.ts" · "site:github.com"처럼 쓰면 그 대상에 손댄 회차가 있는 세션만 (C1)
  const target = TARGET_QUERY.test(q.trim()) ? q.trim() : null;
  const query = queryOf({ q: target ? null : q, target, tool, origin, device });
  const list = useSessionList(query, () => pages.current);
  const devices = useDevices();
  const { ownerOf } = useTeam();
  const deviceName = (id: string | null) =>
    devices.data?.devices.find((d) => d.id === id)?.name ?? null;
  const used = [...new Set((list.data?.sessions ?? []).map((s) => s.deviceId))];
  const filterKey = origin === 'moda' || origin === 'hub' ? origin : tool;
  const sessions = list.data?.sessions ?? [];

  return (
    <>
      <form className="row" action={HREF}>
        <input
          className="input"
          type="search"
          name="q"
          defaultValue={q}
          placeholder="제목 · 폴더 · 말, 또는 file:a.ts · site:github.com"
          aria-label="세션 찾기"
          maxLength={200}
        />
        {tool && <input type="hidden" name="tool" value={tool} />}
        {origin && <input type="hidden" name="origin" value={origin} />}
        {device && <input type="hidden" name="device" value={device} />}
        <button type="submit" className="ghost">
          찾기
        </button>
      </form>
      <nav className="chips" aria-label="도구">
        <Link
          className="chip"
          href={hrefOf({ q, device })}
          aria-current={filterKey === null ? 'true' : undefined}
        >
          모두
        </Link>
        {SESSION_FILTERS.map((f) => (
          <Link
            key={f.key}
            className="chip"
            href={hrefOf({ q, device, ...f.filter })}
            aria-current={filterKey === f.key ? 'true' : undefined}
          >
            {f.name}
          </Link>
        ))}
        {device ? (
          <Link className="chip" href={hrefOf({ q, tool, origin })} aria-current="true">
            {deviceName(device) ?? '기기'} 풀기
          </Link>
        ) : (
          used
            .filter((id) => deviceName(id) !== null)
            .map((id) => (
              <Link key={id} className="chip" href={hrefOf({ q, tool, origin, device: id })}>
                {deviceName(id)}
              </Link>
            ))
        )}
      </nav>
      {list.error && <p className="error">{list.error}</p>}
      {list.data === null ? (
        !list.error && <p className="label-mono loading">불러오는 중…</p>
      ) : sessions.length === 0 ? (
        <p className="rows-empty">
          {query ? '맞는 세션 없음' : '모인 세션 없음. Moida 앱의 세션 탭에서 옮겨요'}
        </p>
      ) : (
        <ul className="list">
          {sessions.map((s) => (
            <li key={s.id}>
              <SessionRow session={s} owner={ownerOf(s.ownerId)} device={deviceName(s.deviceId)} />
            </li>
          ))}
        </ul>
      )}
      {list.data?.next && (
        <button
          type="button"
          className="ghost wide"
          onClick={() => {
            pages.current += 1;
            void list.reload();
          }}
        >
          더 보기
        </button>
      )}
    </>
  );
}

function SessionRow({
  session: s,
  owner,
  device,
}: {
  session: SessionItem;
  /** 남의 세션이면 그 사람의 이름 (O5a) */
  owner: string | null;
  device: string | null;
}) {
  const where = [s.cwd, s.branch].filter(Boolean).join(' · ');
  const signals = Object.entries(s.signals).filter(([k]) => k in SIGNAL_KIND);
  return (
    <Link className="item" href={`${HREF}/${s.id}`}>
      <div className="item-main">
        <b>{s.title ?? s.card.firstAsk ?? '제목 없음'}</b>
        <small>
          {owner && `${owner} · `}
          {sessionSource(s)}
          {device && ` · ${device}`}
          {s.lastAt && ` · ${ago(String(s.lastAt))}`} · 줄 {s.lineCount}
          {where && ` · ${where}`}
        </small>
        {s.turns.length > 0
          ? s.turns.map((t) => (
              <small key={t.n} className="note">
                {t.n}회차. {t.ask ?? '첫 사람 말 앞'}
              </small>
            ))
          : s.hits.length > 0
            ? s.hits.map((h) => (
                <small key={h.seq} className="note">
                  {h.seq}. {h.text}
                </small>
              ))
            : s.card.lastAsk && <small className="note">마지막 말: {s.card.lastAsk}</small>}
      </div>
      {signals.length > 0 && (
        <span className="chips">
          {signals.map(([k, n]) => (
            <span key={k} className="pill">
              {SIGNAL_KIND[k]} {n}
            </span>
          ))}
        </span>
      )}
    </Link>
  );
}
