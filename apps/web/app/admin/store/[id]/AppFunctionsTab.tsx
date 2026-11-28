'use client';

import type { AdminApp } from '../../../_blog/types';
import type { AppFunctionLine, AppFunctions, FunctionCallResult } from '../../../_community/types';
import { api } from '../../../_lib/client-api';
import { ago } from '../../../_lib/time-ago';
import { useAction } from '../../../_lib/use-action';
import { useLiveValue } from '../../../_lib/use-live';
import { CopyButton } from '../../../_ui/CopyButton';
import { AppSecretForm } from './AppSecretForm';

/** 앱의 버전이 바뀌면 함수가 바뀐다 */
const TOPICS: readonly string[] = ['blog.app_code.*'];
const CALLS: Record<string, string> = {
  visitor: '방문자도',
  member: '회원만',
  admin: '관리자만',
};
const RESULTS: Record<string, string> = {
  ok: '성공',
  error: '오류',
  timeout: '시간 초과',
  oom: '메모리 초과',
  refused: '함수 칸 없음',
};
const TRIGGERS: Record<string, string> = {
  call: '화면',
  schedule: '스케줄',
  event: '데이터',
  webhook: '웹훅',
  admin: '시험',
};

/** 함수의 계기들 (화면 · 스케줄 · 데이터 이벤트 · 웹훅) */
function triggersOf(f: AppFunctionLine): string[] {
  const shown: string[] = [];
  if (f.call !== false) shown.push(`화면 ${CALLS[f.call] ?? f.call}`);
  if (f.schedule?.every_minutes) shown.push(`${f.schedule.every_minutes}분마다`);
  if (f.schedule?.daily)
    shown.push(`매일 ${f.schedule.daily} (${f.schedule.time_zone ?? 'Asia/Seoul'})`);
  for (const on of f.on) shown.push(on);
  if (f.webhook) shown.push('웹훅');
  return shown;
}

// 앱 관리 › 함수 (docs/앱함수.md 6장, 원칙 11): 보이는 버전이 moida.json에 선언한 함수와 계기, 나갈 주소, 비밀값(이름과 넣었는지만), 최근 호출.
// 함수의 코드는 앱 코드(functions/)에서 고치고, 함수는 서버가 아니라 함수 칸에서 돈다. 시험 호출은 앱 자신으로(회원 없이) 돈다
export function AppFunctionsTab({ app }: { app: AdminApp }) {
  const action = useAction();
  const tests = useAction();
  const base = `/api/community/admin/${app.id}`;
  const tab = useLiveValue(
    `app-functions:${app.id}`,
    () => api<AppFunctions>('GET', `${base}/functions`),
    TOPICS,
  );
  const data = tab.data;
  const hookOf = (name: string) =>
    typeof window === 'undefined' ? '' : `${window.location.origin}/api/fn-hooks/${app.id}/${name}`;

  return (
    <section className="stack" aria-label="함수">
      {(tab.error || action.problem || tests.problem) && (
        <p className="error">{action.problem ?? tests.problem ?? tab.error}</p>
      )}
      {data === null ? (
        !tab.error && <p className="label-mono loading">불러오는 중…</p>
      ) : data.functions.length === 0 ? (
        <p className="rows-empty">
          함수 없음 · 앱 코드의 moida.json에 functions를 선언하고 functions/&lt;이름&gt;.ts를 두면
          생겨요
        </p>
      ) : (
        <>
          <ul className="list">
            {data.functions.map((f) => (
              <li key={f.name} className="list-cell">
                <div className="item-main">
                  <b>{f.name}</b>
                  <small>
                    {triggersOf(f).join(' · ') || '계기 없음'} · {f.file}
                  </small>
                  {f.nextRunAt && (
                    <small className="label-mono">다음 실행 {f.nextRunAt.slice(0, 16)}</small>
                  )}
                  {f.webhook && (
                    <small className="row">
                      <code>{hookOf(f.name)}</code>
                      <CopyButton text={hookOf(f.name)} />
                    </small>
                  )}
                </div>
                <button
                  type="button"
                  className="ghost small"
                  disabled={tests.busy !== null}
                  onClick={() =>
                    void tests.run(
                      `${f.name}:run`,
                      () => api<FunctionCallResult>('POST', `${base}/functions/${f.name}/run`, {}),
                      {
                        done: (d) =>
                          d.result === 'ok'
                            ? '시험 호출 성공'
                            : `${RESULTS[d.result] ?? d.result}: ${d.error ?? ''}`,
                        reload: tab.reload,
                      },
                    )
                  }
                >
                  시험 호출
                </button>
              </li>
            ))}
          </ul>
          <div className="panel stack">
            <b>나갈 주소</b>
            <small>
              {data.outbound.length === 0
                ? '없음 · 함수는 바깥으로 나가지 못해요 (moida.json의 outbound에 정확한 호스트를 적어요)'
                : data.outbound.join(' · ')}
            </small>
          </div>
        </>
      )}
      {data && data.secrets.length > 0 && (
        <div className="panel stack">
          <b>비밀값</b>
          <small>
            값은 서버 키로 잠가 두고 다시 보이지 않아요. 함수는 moida.secret('이름')으로 읽어요
          </small>
          <ul className="list">
            {data.secrets.map((s) => (
              <li key={s.name} className="list-cell">
                <div className="item-main">
                  <b>{s.name}</b>
                  <small>
                    {s.hasSecret
                      ? `넣음 · ${s.updatedAt ? ago(String(s.updatedAt)) : ''}`
                      : '아직 없음'}
                  </small>
                </div>
                <AppSecretForm
                  name={s.name}
                  busy={action.busy !== null}
                  onSubmit={(value) =>
                    void action.run(
                      `${s.name}:set`,
                      () => api('PUT', `${base}/secrets/${s.name}`, { value }),
                      {
                        done: '저장됨',
                        reload: tab.reload,
                      },
                    )
                  }
                />
                {s.hasSecret && (
                  <button
                    type="button"
                    className="ghost small"
                    disabled={action.busy !== null}
                    onClick={() =>
                      window.confirm(`${s.name}의 값을 지울까요? 이 값을 읽는 함수는 실패해요`) &&
                      void action.run(
                        `${s.name}:remove`,
                        () => api('DELETE', `${base}/secrets/${s.name}`),
                        {
                          done: '지움',
                          reload: tab.reload,
                        },
                      )
                    }
                  >
                    삭제
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {data && data.calls.length > 0 && (
        <div className="panel stack">
          <b>최근 호출</b>
          <ul className="list">
            {data.calls.map((c) => (
              <li key={c.id} className="list-cell">
                <div className="item-main">
                  <small>
                    {c.fn} · {TRIGGERS[c.trigger] ?? c.trigger} · {RESULTS[c.result] ?? c.result} ·{' '}
                    {c.ms}ms · {ago(String(c.startedAt))} · 버전 {c.seq}
                  </small>
                  {c.error && <small className="error">{c.error}</small>}
                  {c.log && (
                    <details>
                      <summary>로그</summary>
                      <pre className="label-mono">{c.log}</pre>
                    </details>
                  )}
                </div>
              </li>
            ))}
          </ul>
          <small>호출 기록은 30일 동안 남아요. 입력 · 결과 값 · 비밀값은 남기지 않아요</small>
        </div>
      )}
    </section>
  );
}
