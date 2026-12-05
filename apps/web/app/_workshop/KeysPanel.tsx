'use client';

import { type FormEvent, useRef, useState } from 'react';
import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { when } from '../_task/labels';
import { CopyButton } from '../_ui/CopyButton';
import { useRoomKeys } from './live';
import type { RoomKeyMade } from './types';

/** 이름의 길이 (서버 RoomKey.LABEL_MAX) · 작업마다 살아 있는 토큰 수 (LIVE_MAX) */
const LABEL_MAX = 40;
const LIVE_MAX = 3;

/** AI 도구에 붙이는 명령 (Claude Code). 다른 도구는 같은 주소 · 머리글을 그 도구의 MCP 설정에 넣는다 */
const commandOf = (made: RoomKeyMade) =>
  `claude mcp add --transport http moida ${made.mcpUrl ?? '<사이트 주소>/mcp'} --header "Authorization: Bearer ${made.token}"`;

// AI 연결 (작업장 W3d, docs/작업장.md 14.4): 편집 권한 이상인 회원이 자기 AI를 이 작업 하나에만 붙인다.
// 토큰은 만든 이 화면에서 한 번만 보인다. 90일 뒤 끝나고, 끊으면 바로 닫힌다. 그 AI는 결과물 읽기 · 새 버전 · 댓글만
export function KeysPanel({ roomId, open }: { roomId: string; open: boolean }) {
  const keys = useRoomKeys(roomId);
  const act = useAction();
  const [label, setLabel] = useState('');
  const [made, setMade] = useState<RoomKeyMade | null>(null);
  const requestId = useRef<string | null>(null);
  const items = keys.data?.items ?? [];

  async function create(event: FormEvent) {
    event.preventDefault();
    requestId.current ??= crypto.randomUUID();
    const rid = requestId.current;
    const reply = await act.run(
      'create',
      () =>
        api<RoomKeyMade>('POST', `/api/rooms/${roomId}/keys`, {
          requestId: rid,
          label: label.trim(),
        }),
      { done: 'AI 연결 만듦', reload: keys.reload },
    );
    if (!reply?.ok) return;
    requestId.current = null;
    setLabel('');
    if (reply.data.token) setMade(reply.data);
  }

  function revoke(id: string) {
    if (!window.confirm('이 연결을 끊을까요? 그 AI는 바로 이 작업에 닿지 못해요')) return;
    if (made?.key.id === id) setMade(null);
    void act.run(id, () => api('POST', `/api/room-keys/${id}/revoke`), {
      done: '연결 끊음',
      reload: keys.reload,
    });
  }

  return (
    <div className="stack">
      <p className="note">
        내 AI 도구(Claude Code 등)를 이 작업에만 연결해요. 그 AI는 결과물을 읽고 새 버전 · 댓글을
        남길 수 있고, 다른 작업 · 기억에는 닿지 않아요. 쓰는 비용은 내 AI 구독이에요
      </p>
      {keys.error && <p className="error">{keys.error}</p>}
      {act.problem && <p className="error">{act.problem}</p>}
      {made?.token && (
        <section className="panel stack" aria-label="새 토큰">
          <b>{made.key.label}</b>
          <small className="note">
            이 화면을 떠나면 다시 볼 수 없어요. 지금 AI 도구에 넣어 두세요
          </small>
          <code className="pre-wrap">{commandOf(made)}</code>
          <div className="row">
            <CopyButton text={commandOf(made)} label="명령 복사" />
            <CopyButton text={made.token} label="토큰만 복사" />
          </div>
        </section>
      )}
      {keys.data === null ? (
        !keys.error && <p className="label-mono loading">불러오는 중…</p>
      ) : items.length === 0 ? (
        <p className="rows-empty">아직 연결한 AI 없음</p>
      ) : (
        <ul className="list" aria-label="AI 연결">
          {items.map((k) => (
            <li key={k.id} className="list-cell app-row">
              <div className="item-main">
                <b>{k.label}</b>
                <small>
                  {when(k.expiresAt)}까지 ·{' '}
                  {k.lastUsedAt ? `마지막 사용 ${when(k.lastUsedAt)}` : '아직 쓰지 않음'}
                </small>
              </div>
              <button
                type="button"
                className="ghost"
                disabled={act.busy !== null}
                onClick={() => revoke(k.id)}
              >
                끊기
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && items.length < LIVE_MAX && (
        <form className="row" onSubmit={create} aria-label="AI 연결 만들기">
          <input
            className="input"
            required
            value={label}
            maxLength={LABEL_MAX}
            placeholder="이름 (예: 노트북의 Claude Code)"
            aria-label="이름"
            onChange={(e) => {
              requestId.current = null;
              setLabel(e.target.value);
            }}
          />
          <button type="submit" className="cta small" disabled={act.busy !== null || !label.trim()}>
            {act.busy === 'create' ? '만드는 중' : '연결 만들기'}
          </button>
        </form>
      )}
    </div>
  );
}
