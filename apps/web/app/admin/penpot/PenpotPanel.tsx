'use client';

import { api } from '../../_lib/client-api';
import { ago } from '../../_lib/time-ago';
import { useAction } from '../../_lib/use-action';
import { useLiveValue } from '../../_lib/use-live';
import type { PenpotSettings } from '../../_workshop/types';
import { ModaPenpotBox } from './ModaPenpotBox';
import { PenpotTokenForm } from './PenpotTokenForm';

const CONFLICT = '다른 곳에서 먼저 바뀌었어요. 새로 읽은 값으로 다시 해 주세요';

// Penpot 연결: 토큰 넣기 · 연결 확인과 디자인 작업에 참여한 회원의 팀 맞추기 상태.
// 맞추기는 참여가 바뀔 때 서버가 하고, 여기는 결과만 보인다. Moda 에이전트 연결은 ModaPenpotBox (W3f-0)
export function PenpotPanel() {
  const settings = useLiveValue(
    'penpot-settings',
    () => api<PenpotSettings>('GET', '/api/penpot-settings'),
    ['workshop.*'],
  );
  const save = useAction();
  const check = useAction();
  const s = settings.data;

  if (!s)
    return settings.error ? (
      <p className="error">{settings.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );

  const saveToken = (token: string | null) =>
    save.run(
      'token',
      () =>
        api<PenpotSettings>('PUT', '/api/penpot-settings', {
          token: token ?? '',
          version: s.version,
        }),
      { done: token ? '토큰 저장됨' : '토큰 뺌', reload: settings.reload, conflict: CONFLICT },
    );

  const runCheck = () =>
    check.run('check', () => api<PenpotSettings>('POST', '/api/penpot-settings/check'), {
      done: '연결 확인함',
      reload: settings.reload,
    });

  return (
    <>
      <section className="panel stack" aria-label="연결">
        {!s.url && (
          <p className="note">
            서버에 Penpot 주소(MOIDA_PENPOT_URL)가 없어요. 넣고 서버를 다시 시작하면 디자인 작업을
            Penpot로 열 수 있어요
          </p>
        )}
        {s.url && (
          <p>
            주소{' '}
            <a href={s.url} target="_blank" rel="noopener noreferrer">
              {s.url}
            </a>
          </p>
        )}
        <p>
          {s.tokenSet ? '토큰 넣음' : '토큰 없음'}
          {s.profileEmail && ` · ${s.profileEmail}로 연결됨`}
          {s.checkedAt && ` · ${ago(s.checkedAt)} 확인`}
        </p>
        {s.error && <p className="error">연결 실패: {s.error}</p>}
        {check.problem && <p className="error">{check.problem}</p>}
        <div className="row">
          <button
            type="button"
            className="ghost"
            disabled={!s.url || !s.tokenSet || check.busy !== null}
            onClick={() => void runCheck()}
          >
            {check.busy ? '확인 중…' : '연결 확인'}
          </button>
        </div>
        <PenpotTokenForm
          key={s.version ?? 0}
          tokenSet={s.tokenSet}
          busy={save.busy !== null}
          saved={save.done === 'token'}
          problem={save.problem}
          onSubmit={(token) => void saveToken(token)}
        />
      </section>
      <ModaPenpotBox settings={s} reload={settings.reload} />
      <section className="panel stack" aria-label="회원 맞추기">
        <h2>회원 맞추기</h2>
        <p className="note">
          디자인 작업에 참여한 회원을 Penpot 팀에 초대해요. 편집 이상은 편집자, 보기 · 댓글은 보기만
        </p>
        {s.members.length === 0 ? (
          <p className="rows-empty">맞춘 회원 없음</p>
        ) : (
          <ul className="list">
            {s.members.map((m) => (
              <li key={`${m.roomId}:${m.memberId}`}>
                <b>{m.email ?? '탈퇴한 회원'}</b> · {m.roomName} ·{' '}
                {m.role === 'editor' ? '편집자' : '보기만'} ·{' '}
                {m.joined ? '팀에 들어옴' : '초대 보냄'} · {ago(m.updatedAt)}
                {m.error && <span className="error"> · {m.error}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
