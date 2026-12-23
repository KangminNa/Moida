'use client';

import { type KeyboardEvent, useState } from 'react';
import { useTeam } from '../../_account/team';
import type { Hub } from '../../_hub/types';
import type { ChatSummary } from '../../_task/types';
import { HomeFind } from './HomeFind';
import { computerName } from './work-rail';

/** 세션 · 컴퓨터는 몇 개까지 보이나 */
const SHOWN = 8;
/** 내 것 찾기(HomeFind)를 펴는 글자 수 */
const FIND_FROM = 2;

// ⌘K 고르기 (C2 2026-12-18): 세션 · 컴퓨터를 이름으로 골라 바꾼다. 아래에는 첫 화면에 있던 내 것 찾기(HomeFind)를 펼친다.
// 컴퓨터를 고르면 지금 세션을 그 컴퓨터로 (/pc와 같다), 세션이 없으면 새 세션의 컴퓨터로
export function WorkPalette({
  chats,
  hubs,
  onSession,
  onComputer,
  onClose,
}: {
  chats: readonly ChatSummary[];
  hubs: readonly Hub[];
  onSession: (id: string) => void;
  onComputer: (target: string) => void;
  onClose: () => void;
}) {
  const team = useTeam();
  const [q, setQ] = useState('');
  const want = q.trim().toLowerCase();
  const sessions = chats
    .filter((c) => !want || c.title.toLowerCase().includes(want))
    .slice(0, SHOWN);
  // 일을 시킬 수 있는 컴퓨터만 (O5a): 내 것과, 관리자면 서버
  const computers = [
    ...(team.admin ? [{ id: 'server', name: '서버' }] : []),
    ...hubs.filter((h) => team.mine(h.ownerId)),
  ]
    .filter((h) => !want || h.name.toLowerCase().includes(want))
    .slice(0, SHOWN);

  function keys(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Escape') onClose();
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (sessions[0]) onSession(sessions[0].id);
    else if (computers[0]) onComputer(computers[0].id);
  }

  return (
    <div className="work-palette-back">
      <button type="button" className="work-palette-shade" aria-label="닫기" onClick={onClose} />
      <div className="work-palette" role="dialog" aria-label="세션 · 컴퓨터 고르기">
        <input
          className="input"
          // biome-ignore lint/a11y/noAutofocus: ⌘K로 연 고르기 칸은 바로 친다
          autoFocus
          value={q}
          placeholder={team.admin ? '세션 · 컴퓨터 · 내 것 찾기' : '세션 · 컴퓨터 찾기'}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={keys}
        />
        {sessions.length > 0 && (
          <section>
            <h3>세션</h3>
            {sessions.map((c) => (
              <button
                key={c.id}
                type="button"
                className="work-pick"
                onClick={() => onSession(c.id)}
              >
                <b className="clamp-1">{c.title}</b>
                <small>
                  {[team.ownerOf(c.ownerId), computerName(c.targetHubId, hubs)]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </button>
            ))}
          </section>
        )}
        {computers.length > 0 && (
          <section>
            <h3>컴퓨터</h3>
            {computers.map((h) => (
              <button
                key={h.id}
                type="button"
                className="work-pick"
                onClick={() => onComputer(h.id)}
              >
                <b>{h.name}</b>
                {'online' in h && <small>{h.online ? '켜짐' : '꺼짐'}</small>}
              </button>
            ))}
          </section>
        )}
        {team.admin && want.length >= FIND_FROM && <HomeFind q={q.trim()} />}
      </div>
    </div>
  );
}
