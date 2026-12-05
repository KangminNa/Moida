'use client';

import { api } from '../../_lib/client-api';
import { ago } from '../../_lib/time-ago';
import { useAction } from '../../_lib/use-action';
import type { PenpotSettings } from '../../_workshop/types';

// Moda 에이전트의 Penpot 계정 (W3f-0, docs/작업장.md 14.7): 서버가 서버 브라우저로 Penpot에 Moda로 들어가
// 접근 토큰 · MCP 키를 받아 둔다. 연결하면 디자인 작업마다 Moda가 편집자로 팀에 들어간다
export function ModaPenpotBox({
  settings,
  reload,
}: {
  settings: PenpotSettings;
  reload: () => void;
}) {
  const act = useAction();
  const m = settings.moda;
  const connect = () =>
    act.run('connect', () => api<PenpotSettings>('POST', '/api/penpot-settings/moda'), {
      done: 'Moda 에이전트 연결함',
      reload,
    });
  const forget = () =>
    act.run('forget', () => api<PenpotSettings>('DELETE', '/api/penpot-settings/moda'), {
      done: 'Moda 에이전트 연결 끊음',
      reload,
    });

  return (
    <section className="panel stack" aria-label="Moda 에이전트">
      <h2>Moda 에이전트</h2>
      <p className="note">
        Penpot에 Moda 에이전트 계정을 만들고 디자인 작업 팀에 편집자로 넣어요. 서버 브라우저와
        관리자 토큰이 있어야 하고, Penpot은 2.19 이상이어야 해요
      </p>
      <p>
        {m.connected ? '연결됨' : '연결 안 함'}
        {m.connected && (m.mcpReady ? ' · MCP 키 있음' : ' · MCP 키 없음')}
        {m.checkedAt && ` · ${ago(m.checkedAt)} 확인`}
      </p>
      {m.error && <p className="error">연결 실패: {m.error}</p>}
      {act.problem && <p className="error">{act.problem}</p>}
      <div className="row">
        <button
          type="button"
          className={m.connected ? 'ghost' : undefined}
          disabled={!settings.url || !settings.tokenSet || act.busy !== null}
          onClick={() => void connect()}
        >
          {act.busy === 'connect' ? '연결 중…' : m.connected ? '다시 연결' : 'Moda 연결'}
        </button>
        {m.connected && (
          <button
            type="button"
            className="ghost"
            disabled={act.busy !== null}
            onClick={() => void forget()}
          >
            {act.busy === 'forget' ? '끊는 중…' : '연결 끊기'}
          </button>
        )}
      </div>
    </section>
  );
}
