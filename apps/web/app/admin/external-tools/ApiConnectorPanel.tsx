'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '../../_lib/client-api';
import { ago } from '../../_lib/time-ago';
import { useAction } from '../../_lib/use-action';
import { useApiConnectors } from '../../_task/live';
import type { ApiCallLine, ApiConnector, ExternalToolOAuthStart } from '../../_task/types';
import { ApiKeysForm } from './ApiKeysForm';
import { CALL_STATE, RecentCalls } from './ApiRecentCalls';
import { type ApiTryBody, ApiTryForm } from './ApiTryForm';
import { loginLine, oauthReturn } from './ConnectorHealth';
import { type OAuthClientBody, OAuthClientForm } from './OAuthClientForm';

const CONFLICT = '이미 바뀐 커넥터예요. 최신 내용을 다시 읽었어요';
/** 줄 안에 펼친 것 */
type Opened = 'keys' | 'try' | 'calls' | 'client';
const EFFECT: Readonly<Record<string, string>> = {
  read: '조회',
  spend: '돈이 듦',
  write: '바깥에 남김',
};

/** 목록의 상태 칩 */
function stateOf(c: ApiConnector): string {
  if (c.status === 'proposed') return '승인 기다림';
  if (c.status === 'off') return '꺼짐';
  if (c.oauth?.needsLogin) return '로그인 필요';
  return c.keys.some((k) => !k.set) ? '키 필요' : '켜짐';
}

// API 커넥터 (2026-11-24 도구를 찾아 붙이기): 원격 MCP가 없는 서비스의 REST API를 에이전트가 쓴 정의서로 붙인 것.
// 만들기 단추는 없다: 대화에서 "○○ 붙여줘"라고 하면 에이전트가 찾아 제안하고(propose_api) 승인 카드로 켠다.
// 여기서는 키 넣기 · 하루 한도 · 켜기 · 끄기 · 시험 · 최근 부르기 · 지우기.
// OAuth로만 열리는 API(2026-11-29): 로그인 · 클라이언트(자동 등록이 없는 로그인 서버) · 로그인 상태. 인증은 MCP 커넥터와 같은 길이다
export function ApiConnectorPanel({ connected }: { connected: string | null }) {
  const router = useRouter();
  const connectors = useApiConnectors();
  const client = useAction();
  /** 로그인에서 돌아온 커넥터: 주소에서 지운 뒤에도 남게 처음 값만 쥔다 */
  const [returned] = useState(connected);
  useEffect(() => {
    if (connected) router.replace('/admin/external-tools', { scroll: false });
  }, [connected, router]);
  const action = useAction();
  const keys = useAction();
  const tried = useAction();
  const [open, setOpen] = useState<{ id: string; what: Opened } | null>(null);
  const list = connectors.data?.connectors ?? null;
  const reload = connectors.reload;

  const toggle = (c: ApiConnector) => {
    const on = c.status !== 'active';
    void action.run(
      c.id,
      () => api('PATCH', `/api/api-connectors/${c.id}`, { enabled: on, version: c.version }),
      { done: `${c.title} ${on ? '켬' : '끔'}`, reload, conflict: CONFLICT },
    );
  };

  const limit = (c: ApiConnector) => {
    const raw = window.prompt(
      '돈이 드는 동작을 하루(24시간)에 몇 번까지? 넘으면 부를 때마다 승인',
      String(c.dailyMax),
    );
    if (raw === null) return;
    void action.run(
      c.id,
      () =>
        api('PATCH', `/api/api-connectors/${c.id}`, { dailyMax: Number(raw), version: c.version }),
      { done: `${c.title} 하루 한도 ${raw}번`, reload, conflict: CONFLICT },
    );
  };

  const remove = (c: ApiConnector) => {
    if (
      !window.confirm(
        `${c.title}을 지울까요? 정의서 · 키 · 부르기 기록이 함께 사라져요 (결과물은 남아요)`,
      )
    )
      return;
    void action.run(
      c.id,
      () => api('POST', `/api/api-connectors/${c.id}/delete`, { version: c.version }),
      {
        done: `${c.title} 지움`,
        reload,
        conflict: CONFLICT,
      },
    );
  };

  const saveKeys = async (c: ApiConnector, values: Record<string, string>) => {
    const reply = await keys.run(
      c.id,
      () => api('POST', `/api/api-connectors/${c.id}/keys`, { version: c.version, keys: values }),
      { done: `${c.title} 키 저장`, reload, conflict: CONFLICT },
    );
    if (reply?.ok) setOpen(null);
    return reply?.ok === true;
  };

  const tryOut = async (c: ApiConnector, body: ApiTryBody) => {
    const reply = await tried.run(
      c.id,
      () => api<ApiCallLine>('POST', `/api/api-connectors/${c.id}/try`, body),
      {
        done: (r) => `시험: ${CALL_STATE[r.status] ?? r.status}`,
        reload,
      },
    );
    if (reply?.ok) setOpen({ id: c.id, what: 'calls' });
    return reply?.ok === true;
  };

  /** OAuth 로그인: 서버가 로그인 서버를 찾아 준 주소로 같은 탭에서 간다 */
  const login = async (c: ApiConnector) => {
    const reply = await action.run(
      c.id,
      () =>
        api<ExternalToolOAuthStart>('POST', `/api/api-connectors/${c.id}/oauth/start`, {
          version: c.version,
        }),
      { reload, conflict: CONFLICT },
    );
    if (reply?.ok) window.location.assign(reply.data.url);
  };

  const saveClient = async (c: ApiConnector, body: OAuthClientBody) => {
    const reply = await client.run(
      c.id,
      () =>
        api('POST', `/api/api-connectors/${c.id}/oauth/client`, { ...body, version: c.version }),
      { done: `${c.title} 클라이언트 저장`, reload, conflict: CONFLICT },
    );
    if (reply?.ok) setOpen(null);
    return reply?.ok === true;
  };

  const show = (c: ApiConnector, what: Opened) =>
    setOpen(open?.id === c.id && open.what === what ? null : { id: c.id, what });

  return (
    <>
      <header className="page-head">
        <div>
          <h2>API 커넥터</h2>
          <p>
            원격 MCP가 없는 서비스. 에이전트가 API 문서로 정의서를 내고 승인하면 모든 에이전트가 씀.
            부르기는 서버가 하고 키는 서버 밖으로 나가지 않음
          </p>
        </div>
      </header>
      {returned && (
        <p className="note" role="status">
          {oauthReturn(
            null,
            list?.find((c) => c.id === returned),
          )}
        </p>
      )}
      {(action.problem ?? connectors.error) && (
        <p className="error">{action.problem ?? connectors.error}</p>
      )}
      {list === null ? (
        !connectors.error && <p className="label-mono loading">불러오는 중…</p>
      ) : list.length === 0 ? (
        <p className="rows-empty">
          API 커넥터 없음. 대화에서 "○○ 붙여줘"라고 하면 에이전트가 찾아 제안해요
        </p>
      ) : (
        <ul className="list" aria-label="API 커넥터">
          {list.map((c) => (
            <li key={c.id} className="list-cell schedule-row connector-row">
              <div className="item-main">
                <b>
                  {c.title} <span className="pill">{stateOf(c)}</span>
                </b>
                <small>
                  {c.name} · {c.base} · 오늘 {c.spentToday}/{c.dailyMax}번
                  {c.source.kind ? ` · 찾은 곳 ${c.source.kind}` : ''}
                  {c.lastUsedAt ? ` · 마지막 ${ago(c.lastUsedAt)}` : ''}
                </small>
                <small>
                  {c.operations
                    .map((o) => `${o.title}(${EFFECT[o.effect] ?? o.effect})`)
                    .join(' · ')}
                </small>
                {c.pending && (
                  <small>승인 기다리는 새 버전: 동작 {c.pending.operations.length}개</small>
                )}
                {c.oauth && loginLine(c.oauth) && <small>{loginLine(c.oauth)}</small>}
                {c.oauth?.error && <small className="error">로그인 실패: {c.oauth.error}</small>}
                {c.lastError && <small className="error">마지막 실패: {c.lastError}</small>}
                {c.note && <small className="clamp">제안한 까닭: {c.note}</small>}
                {c.status === 'proposed' && (
                  <small>
                    승인을 기다려요: <Link href="/admin/approvals">승인</Link>에서 정하면 켜지고 그
                    뒤 키를 넣어요
                  </small>
                )}
                {open?.id === c.id && open.what === 'keys' && (
                  <ApiKeysForm
                    connector={c}
                    busy={keys.busy !== null}
                    problem={keys.problem}
                    onSubmit={(v) => saveKeys(c, v)}
                    onEdit={keys.clear}
                  />
                )}
                {open?.id === c.id && open.what === 'try' && (
                  <ApiTryForm
                    connector={c}
                    busy={tried.busy !== null}
                    problem={tried.problem}
                    onSubmit={(b) => tryOut(c, b)}
                    onEdit={tried.clear}
                  />
                )}
                {open?.id === c.id && open.what === 'calls' && <RecentCalls connector={c} />}
                {open?.id === c.id && open.what === 'client' && c.oauth && (
                  <OAuthClientForm
                    clientId={c.oauth.clientId}
                    secretSet={c.oauth.clientSecretSet}
                    redirectUri={connectors.data?.redirectUri ?? null}
                    busy={client.busy !== null}
                    problem={client.problem}
                    onSubmit={(body) => saveClient(c, body)}
                    onEdit={client.clear}
                  />
                )}
              </div>
              {c.status !== 'proposed' && (
                <div className="row">
                  {c.oauth && (
                    <button
                      type="button"
                      className={c.oauth.needsLogin ? 'cta small' : 'ghost'}
                      disabled={action.busy === c.id}
                      onClick={() => void login(c)}
                    >
                      {c.oauth.needsLogin ? '로그인' : '다시 로그인'}
                    </button>
                  )}
                  {c.oauth && (
                    <button type="button" className="ghost" onClick={() => show(c, 'client')}>
                      클라이언트
                    </button>
                  )}
                  {c.keys.length > 0 && (
                    <button
                      type="button"
                      className={c.keys.some((k) => !k.set) ? 'cta small' : 'ghost'}
                      onClick={() => show(c, 'keys')}
                    >
                      키 넣기
                    </button>
                  )}
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => show(c, 'try')}
                    disabled={c.status !== 'active'}
                  >
                    시험
                  </button>
                  <button type="button" className="ghost" onClick={() => show(c, 'calls')}>
                    최근 부르기
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    disabled={action.busy === c.id}
                    onClick={() => limit(c)}
                  >
                    하루 한도
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    disabled={action.busy === c.id}
                    onClick={() => toggle(c)}
                  >
                    {c.status === 'active' ? '끄기' : '켜기'}
                  </button>
                  <button
                    type="button"
                    className="ghost"
                    disabled={action.busy === c.id}
                    onClick={() => remove(c)}
                  >
                    지우기
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
