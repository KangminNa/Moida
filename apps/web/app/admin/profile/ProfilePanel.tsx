'use client';

import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { when } from '../../_task/labels';
import { useProfile } from '../../_task/live';
import type { ProfileNote } from '../../_task/types';
import { PROFILE_BLOCKS, ProfileForm } from './ProfileForm';

const CONFLICT = '이미 바뀐 기록이에요. 최신 내용을 다시 읽었어요';

// 나에 대한 기록 (Moida 2 S4b): 직접 쓴 줄은 확정, AI가 제안해 승인한 줄은 출처 · 확정/추정과 함께.
// 쓰기 · 끝내기 · 지우기는 여기서 바로 (사람이 정한 것), AI의 바꾸기는 대화의 승인으로만
export function ProfilePanel() {
  const profile = useProfile();
  const action = useAction();
  const notes = profile.data?.notes;
  const ended = profile.data?.ended ?? [];

  function add(body: { block: string; body: string }) {
    void action.run(
      'add',
      () => api('POST', '/api/profile/notes', { ...body, requestId: crypto.randomUUID() }),
      { done: '기록 더함', reload: profile.reload },
    );
  }

  function end(note: ProfileNote) {
    void action.run(
      note.id,
      () => api('POST', `/api/profile/notes/${note.id}/end`, { version: note.version }),
      { done: '기록 끝냄', reload: profile.reload, conflict: CONFLICT },
    );
  }

  function remove(note: ProfileNote) {
    if (!window.confirm('이 기록을 완전히 지울까요? 끝낸 기록으로도 남지 않고 되살릴 수 없어요'))
      return;
    void action.run(
      `remove:${note.id}`,
      () => api('DELETE', `/api/profile/notes/${note.id}`, { version: note.version }),
      { done: '기록 지움', reload: profile.reload, conflict: CONFLICT },
    );
  }

  const row = (note: ProfileNote) => (
    <li key={note.id} className="item">
      <div className="item-main">
        <b>
          {note.body}
          {note.certainty === 'inferred' ? ' (추정)' : ''}
        </b>
        <small>
          {note.writtenBy === 'owner' ? '직접 씀' : 'AI 제안 · 승인'}
          {note.source ? ` · 출처 ${note.source}` : ''} ·{' '}
          {note.endedAt ? `끝냄 ${when(note.endedAt)}` : when(note.createdAt)}
        </small>
      </div>
      {!note.endedAt && (
        <button
          type="button"
          className="ghost"
          disabled={action.busy !== null}
          onClick={() => end(note)}
        >
          끝내기
        </button>
      )}
      <button
        type="button"
        className="ghost danger"
        disabled={action.busy !== null}
        onClick={() => remove(note)}
      >
        지우기
      </button>
    </li>
  );

  return (
    <>
      <p className="note">
        모든 에이전트가 일마다 받는 기록이에요. 블록마다 2,000자까지예요. 바뀐 사실은 옛 줄을 끝내고
        새 줄을 써요 (끝낸 줄은 기록으로 남아요).
      </p>
      {(profile.error ?? action.problem) && (
        <p className="error">{profile.error ?? action.problem}</p>
      )}
      <ProfileForm busy={action.busy !== null} onSubmit={add} />
      {notes === undefined ? (
        !profile.error && <p className="label-mono loading">불러오는 중…</p>
      ) : (
        <>
          {PROFILE_BLOCKS.map((block) => {
            const lines = notes.filter((n) => n.block === block.key);
            return (
              <section key={block.key} className="panel" aria-labelledby={`profile-${block.key}`}>
                <div className="sec-title flat">
                  <h2 id={`profile-${block.key}`}>{block.name}</h2>
                </div>
                {lines.length === 0 ? (
                  <p className="rows-empty">아직 기록 없음</p>
                ) : (
                  <ul className="list" aria-label={`${block.name} 기록`}>
                    {lines.map(row)}
                  </ul>
                )}
              </section>
            );
          })}
          {ended.length > 0 && (
            <section className="panel" aria-labelledby="profile-ended">
              <div className="sec-title flat">
                <h2 id="profile-ended">끝낸 기록</h2>
              </div>
              <ul className="list" aria-label="끝낸 기록">
                {ended.map(row)}
              </ul>
            </section>
          )}
        </>
      )}
    </>
  );
}
