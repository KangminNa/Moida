'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useState } from 'react';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { useExternalTools } from '../../_task/live';
import type { ExternalTool, ExternalToolOAuthStart } from '../../_task/types';
import { CatalogDrift, ConnectorHealth, connectorState, oauthReturn } from './ConnectorHealth';
import { ExternalToolActions } from './ExternalToolActions';
import { type ExternalToolBody, ExternalToolForm } from './ExternalToolForm';
import { LocalEnvForm } from './LocalToolFields';
import { type OAuthClientBody, OAuthClientForm } from './OAuthClientForm';

const NEW = 'new';
const SCREEN = '/admin/external-tools';
const CONFLICT = '이미 바뀐 도구예요. 최신 내용을 다시 읽었어요';

// 외부 도구 (2차 7단계): 바깥 서비스의 원격 MCP 서버. 에이전트 편집에서 허락하면 러너가 그 에이전트의 일에만 붙인다.
// AI가 제안한 도구는 승인(결과 카드)로 정한다. 토큰은 넣기만 하고 다시 보이지 않는다.
// 연결 확인(2026-11-15 MCP 1단계)은 러너가 하고(도구 목록 · 실패 까닭), 에이전트의 일에서 부른 때 · 오류가 함께 보인다.
// OAuth 로그인(C1): "로그인"이 로그인 서버의 주소를 받아 같은 탭으로 간다. 돌아오면 결과를 한 번 보이고 주소에서 지운다.
// 자동 등록이 없는 로그인 서버(2026-11-29)는 "클라이언트"에 미리 등록한 client_id · client_secret을 넣은 뒤 로그인한다.
export function ExternalToolPanel({
  connected,
  oauthProblem,
}: {
  /** 로그인에서 돌아온 커넥터 id (?connected=) */
  connected: string | null;
  /** 로그인에서 돌아온 실패 까닭 (?oauth_error=) */
  oauthProblem: string | null;
}) {
  const router = useRouter();
  const tools = useExternalTools();
  const action = useAction();
  const save = useAction();
  const token = useAction();
  const client = useAction();
  const [clientFor, setClientFor] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [secretFor, setSecretFor] = useState<string | null>(null);
  const [secret, setSecret] = useState('');
  /** 연결 확인을 맡긴 도구 → 그때의 checkedAt (결과가 오면 값이 달라져 "확인 중"이 풀린다) */
  const [checking, setChecking] = useState<Readonly<Record<string, string | null>>>({});
  /** 돌아온 결과: 주소에서 지운 뒤에도 남게 처음 값만 쥔다 */
  const [returned] = useState(() =>
    connected || oauthProblem ? { connected, oauthProblem } : null,
  );
  const list = tools.data?.tools ?? null;
  const problem = action.problem ?? tools.error;

  // 새로 고침 · 뒤로 가기에 같은 결과가 다시 뜨지 않게 주소의 쿼리를 바꿔치기로 지운다
  useEffect(() => {
    if (connected || oauthProblem) router.replace(SCREEN, { scroll: false });
  }, [connected, oauthProblem, router]);

  function close() {
    setOpen(null);
    save.clear();
  }

  async function submit(target: ExternalTool | null, body: ExternalToolBody, requestId: string) {
    const reply = await save.run(
      'save',
      () =>
        target
          ? api('PATCH', `/api/external-tools/${target.id}`, { ...body, version: target.version })
          : api('POST', '/api/external-tools', { ...body, requestId }),
      { done: `${body.title} 저장됨`, reload: tools.reload, conflict: CONFLICT },
    );
    if (reply?.ok) setOpen(null);
    return reply?.ok === true;
  }

  function toggle(tool: ExternalTool) {
    const on = tool.status !== 'active';
    void action.run(
      tool.id,
      () => api('PATCH', `/api/external-tools/${tool.id}`, { enabled: on, version: tool.version }),
      { done: `${tool.title} ${on ? '켬' : '끔'}`, reload: tools.reload, conflict: CONFLICT },
    );
  }

  /** 바뀐 도구 목록 승인 (C3): 본 바뀐 때와 함께. 그사이 또 바뀌었으면 409로 다시 읽는다 */
  function approveCatalog(tool: ExternalTool) {
    if (
      !window.confirm(
        `${tool.title}의 바뀐 도구를 승인할까요? 승인하면 에이전트가 다시 이 MCP를 써요`,
      )
    )
      return;
    void action.run(
      tool.id,
      () =>
        api('POST', `/api/external-tools/${tool.id}/catalog/approve`, {
          changedAt: tool.catalogChangedAt,
        }),
      { done: `${tool.title} 바뀐 도구 승인됨`, reload: tools.reload },
    );
  }

  async function check(tool: ExternalTool) {
    const reply = await action.run(
      tool.id,
      () => api('POST', `/api/external-tools/${tool.id}/check`, {}),
      { done: `${tool.title} 연결 확인 맡김`, reload: tools.reload },
    );
    if (reply?.ok) setChecking((c) => ({ ...c, [tool.id]: tool.checkedAt }));
  }

  /** OAuth 로그인: 서버가 로그인 서버를 찾아(처음이면 등록) 준 주소로 같은 탭에서 간다. 돌아오면 이 화면으로 */
  async function login(tool: ExternalTool) {
    const reply = await action.run(
      tool.id,
      () =>
        api<ExternalToolOAuthStart>('POST', `/api/external-tools/${tool.id}/oauth/start`, {
          version: tool.version,
        }),
      { reload: tools.reload, conflict: CONFLICT },
    );
    if (reply?.ok) window.location.assign(reply.data.url);
  }

  /** 미리 등록한 클라이언트 넣기 · 지우기 (client_secret은 돌아오지 않는다) */
  async function saveClient(tool: ExternalTool, body: OAuthClientBody) {
    const reply = await client.run(
      tool.id,
      () =>
        api('POST', `/api/external-tools/${tool.id}/oauth/client`, {
          ...body,
          version: tool.version,
        }),
      { done: `${tool.title} 클라이언트 저장`, reload: tools.reload, conflict: CONFLICT },
    );
    if (reply?.ok) setClientFor(null);
    return reply?.ok === true;
  }

  function remove(tool: ExternalTool) {
    const who =
      tool.agents.length > 0 ? ` 허락한 에이전트 ${tool.agents.length}명에게서도 빠져요.` : '';
    if (!window.confirm(`${tool.title} 도구를 지울까요?${who}`)) return;
    void action.run(
      tool.id,
      () => api('POST', `/api/external-tools/${tool.id}/delete`, { version: tool.version }),
      { done: `${tool.title} 삭제`, reload: tools.reload, conflict: CONFLICT },
    );
  }

  async function putEnv(tool: ExternalTool, env: Record<string, string>) {
    const reply = await token.run(
      tool.id,
      () => api('POST', `/api/external-tools/${tool.id}/env`, { env, version: tool.version }),
      { done: `${tool.title} 환경 변수 저장`, reload: tools.reload, conflict: CONFLICT },
    );
    if (reply?.ok) setSecretFor(null);
  }

  async function putSecret(event: FormEvent, tool: ExternalTool) {
    event.preventDefault();
    const reply = await token.run(
      tool.id,
      () => api('POST', `/api/external-tools/${tool.id}/secret`, { secret, version: tool.version }),
      { done: `${tool.title} 토큰 저장`, reload: tools.reload, conflict: CONFLICT },
    );
    if (!reply?.ok) return;
    setSecret('');
    setSecretFor(null);
  }

  const form = (tool: ExternalTool | null) => (
    <ExternalToolForm
      key={tool?.version ?? NEW}
      tool={tool}
      busy={save.busy !== null}
      problem={save.problem}
      onSubmit={(body, requestId) => submit(tool, body, requestId)}
      onEdit={save.clear}
      onClose={close}
    />
  );

  return (
    <>
      <header className="page-head">
        <div>
          <h1>MCP</h1>
          <p>바깥 서비스의 MCP. 에이전트 화면에서 허락한 에이전트의 일에만 붙고 일할 때 먼저 씀</p>
        </div>
        {open !== NEW && (
          <button type="button" className="cta small" onClick={() => setOpen(NEW)}>
            MCP 추가
          </button>
        )}
      </header>
      {returned && (
        <p className={returned.oauthProblem ? 'error' : 'note'} role="status">
          {oauthReturn(
            returned.oauthProblem,
            list?.find((t) => t.id === returned.connected),
          )}
        </p>
      )}
      {problem && <p className="error">{problem}</p>}
      {open === NEW && form(null)}
      {list === null ? (
        !problem && <p className="label-mono loading">불러오는 중…</p>
      ) : list.length === 0 ? (
        <p className="rows-empty">MCP 없음</p>
      ) : (
        <ul className="list" aria-label="MCP">
          {list.map((t) =>
            open === t.id ? (
              <li key={t.id} className="list-cell">
                {form(t)}
              </li>
            ) : (
              <li key={t.id} className="list-cell schedule-row connector-row">
                <div className="item-main">
                  <b>
                    {t.title}{' '}
                    <span className="pill">
                      {connectorState(t, checking[t.id] === t.checkedAt)}
                    </span>
                  </b>
                  <small>
                    x-{t.name} · {t.local ? `npm ${t.local.package}` : t.url}
                    {t.local?.envNames.length
                      ? ` · 환경 변수 ${t.local.hasEnv ? '있음' : '없음'}`
                      : ''}
                    {t.headerName ? ` · 토큰 ${t.hasSecret ? '있음' : '없음'}` : ''}
                    {t.oauth
                      ? ` · OAuth${t.oauth.issuer ? ` ${new URL(t.oauth.issuer).host}` : ''}`
                      : ''}
                    {t.oauth?.scope
                      ? ` · 권한 ${t.oauth.scope
                          .split(' ')
                          .map((s) => s.split('/').pop())
                          .join(', ')}`
                      : ''}{' '}
                    · 허락: {t.agents.map((a) => a.name).join(', ') || '없음'}
                  </small>
                  {t.note && <small className="clamp">제안한 까닭: {t.note}</small>}
                  <ConnectorHealth tool={t} />
                  <CatalogDrift tool={t} />
                  {secretFor === t.id && t.local && (
                    <LocalEnvForm
                      names={t.local.envNames}
                      busy={token.busy !== null}
                      onSubmit={(env) => void putEnv(t, env)}
                      onEdit={token.clear}
                    />
                  )}
                  {secretFor === t.id && !t.local && (
                    <form className="row" onSubmit={(e) => putSecret(e, t)}>
                      <input
                        className="input"
                        type="password"
                        autoComplete="off"
                        aria-label={`${t.title} 토큰`}
                        value={secret}
                        required
                        maxLength={4000}
                        placeholder={`${t.headerName}에 실을 값`}
                        onChange={(e) => {
                          token.clear();
                          setSecret(e.target.value);
                        }}
                      />
                      <button type="submit" className="cta small" disabled={token.busy !== null}>
                        저장
                      </button>
                    </form>
                  )}
                  {secretFor === t.id && token.problem && <p className="error">{token.problem}</p>}
                  {clientFor === t.id && t.oauth && (
                    <OAuthClientForm
                      key={`${t.oauth.clientId}:${t.oauth.clientSecretSet}`}
                      clientId={t.oauth.clientId}
                      secretSet={t.oauth.clientSecretSet}
                      redirectUri={tools.data?.redirectUri ?? null}
                      busy={client.busy !== null}
                      problem={client.problem}
                      onSubmit={(body) => saveClient(t, body)}
                      onEdit={client.clear}
                    />
                  )}
                </div>
                <ExternalToolActions
                  tool={t}
                  busy={action.busy === t.id}
                  onApproveCatalog={() => approveCatalog(t)}
                  onCheck={() => void check(t)}
                  onLogin={() => void login(t)}
                  onClient={() => setClientFor(clientFor === t.id ? null : t.id)}
                  onSecret={() => setSecretFor(secretFor === t.id ? null : t.id)}
                  onEnv={() => setSecretFor(secretFor === t.id ? null : t.id)}
                  onToggle={() => toggle(t)}
                  onEdit={() => setOpen(t.id)}
                  onRemove={() => remove(t)}
                />
              </li>
            ),
          )}
        </ul>
      )}
    </>
  );
}
