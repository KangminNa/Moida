'use client';

import { useHubSessions } from '../../_hub/live';
import { api } from '../../_lib/client-api';
import { ago } from '../../_lib/time-ago';
import type { Action } from '../../_lib/use-action';

/** 세션 도구 이름 (앱 core의 SessionAuto.TOOLS) */
const TOOL_LABEL: Record<string, string> = { claude_code: 'Claude Code', codex: 'Codex' };
/** 최근 세션은 몇 줄까지 보이나 (앱은 20개까지 알린다) */
const RECENT_SHOWN = 8;

/**
 * 그 컴퓨터의 세션 가져오기 (L1 2026-12-20, docs/허브.md 5k): 앱의 세션 탭과 같은 것을 웹에서.
 * 보이는 것은 앱이 알린 마지막 상태이고, 켜기 · 가져오기는 앱에 보내 앱이 한다 (세션 파일은 그 컴퓨터에 있다)
 */
export function HubSessions({ hubId, action }: { hubId: string; action: Action }) {
  const live = useHubSessions(hubId);
  const view = live.data;
  if (!view)
    return live.error ? (
      <p className="error">{live.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  if (!view.online) return <p className="note rows-empty">앱이 꺼져 있어요</p>;
  const state = view.state;
  if (!state)
    return (
      <p className="note rows-empty">앱이 아직 알리지 않았어요 · 앱을 새 판으로 올려 주세요</p>
    );

  const busy = action.busy !== null || state.busy !== null;
  const due = state.tools.reduce((n, t) => n + t.due, 0);
  const auto = (on: boolean, from: 'now' | 'all' | null) =>
    action.run(
      'sessions:auto',
      () => api('POST', `/api/hubs/${hubId}/sessions/auto`, { on, from }),
      { done: on ? '저절로 모으기를 켰어요' : '저절로 모으기를 껐어요', reload: live.reload },
    );
  const importNow = () =>
    action.run('sessions:import', () => api('POST', `/api/hubs/${hubId}/sessions/import`, {}), {
      done: '가져오기를 시작했어요',
      reload: live.reload,
    });

  return (
    <div className="hub-sessions">
      <ul className="list" aria-label="도구마다 세션">
        {state.tools.length === 0 && <li className="note">이 컴퓨터에서 찾은 세션 없음</li>}
        {state.tools.map((t) => (
          <li key={t.tool} className="row">
            <span className="item-main">{t.label}</span>
            <small>
              {t.files}개{t.due > 0 ? ` · 새로 ${t.due}개` : ' · 다 보냄'}
            </small>
          </li>
        ))}
      </ul>

      <div className="row">
        <button
          type="button"
          className={due > 0 ? 'cta small' : 'ghost small'}
          disabled={busy}
          onClick={() => void importNow()}
        >
          {state.busy ? `가져오는 중 ${state.busy.done} / ${state.busy.total}` : '지금 가져오기'}
        </button>
      </div>
      {state.last && (
        <p className="note">
          마지막 {ago(state.last.at)} · 보냄 {state.last.sent} · 같음 {state.last.same}
          {state.last.failed > 0 ? ` · 실패 ${state.last.failed}` : ''}
          {state.last.stopped ? ` · 멈춤: ${state.last.stopped}` : ''}
        </p>
      )}

      <div className="row hub-head">
        <span className="item-main">
          저절로 모으기
          <small className="note">
            {' '}
            {state.auto.on
              ? `5분마다 · ${state.auto.since ? `${ago(state.auto.since)}부터` : '옛 세션도'}`
              : '꺼짐'}
          </small>
        </span>
        {state.auto.on ? (
          <button
            type="button"
            className="ghost small"
            disabled={action.busy !== null}
            onClick={() => void auto(false, null)}
          >
            끄기
          </button>
        ) : (
          <>
            <button
              type="button"
              className="ghost small"
              title="켠 뒤에 바뀐 세션만"
              disabled={action.busy !== null}
              onClick={() => void auto(true, 'now')}
            >
              지금부터
            </button>
            <button
              type="button"
              className="ghost small"
              title="이 컴퓨터의 옛 세션까지"
              disabled={action.busy !== null}
              onClick={() => void auto(true, 'all')}
            >
              옛 세션도
            </button>
          </>
        )}
      </div>
      {state.auto.cliToo && (
        <p className="note">이 컴퓨터는 CLI로도 보낸 적이 있어요 · 같은 세션이 둘일 수 있어요</p>
      )}

      {state.recent.length > 0 && (
        <ul className="list" aria-label="최근 세션">
          {state.recent.slice(0, RECENT_SHOWN).map((r) => (
            <li key={`${r.tool}:${r.name}:${r.at}`} className="row">
              <span className="item-main">{r.name}</span>
              <small>
                {TOOL_LABEL[r.tool] ?? r.tool} · {ago(r.at)}
                {r.sent ? '' : ' · 안 보냄'}
              </small>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
