'use client';

import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { when } from '../../_task/labels';
import { useLessons } from '../../_task/live';
import type { Lesson } from '../../_task/types';
import { LessonForm } from './LessonForm';

const CONFLICT = '이미 바뀐 교훈이에요. 최신 내용을 다시 읽었어요';
const STATUS: Record<string, string> = { active: '쓰는 중', candidate: '후보', retired: '내림' };

// 스킬의 교훈 (Moida 2 S4c, 배운 규칙을 스킬의 "## 교훈" 줄로 합침). 에이전트가 propose_lesson으로 낸 줄은 후보이고
// 같은 교훈이 한 번 더 나오면 쓰는 줄이 된다. 관리자가 쓴 줄은 바로 쓰는 줄. 내리기 · 되살리기는 여기서 바로
export function SkillLessons({ skills }: { skills: readonly string[] }) {
  const lessons = useLessons();
  const action = useAction();
  const list = lessons.data?.lessons;
  const live = list?.filter((l) => l.status !== 'retired') ?? [];
  const retired = list?.filter((l) => l.status === 'retired') ?? [];

  function flip(lesson: Lesson) {
    const retire = lesson.status !== 'retired';
    if (
      retire &&
      !window.confirm(
        `${lesson.name}을(를) 내릴까요? 에이전트에게 더 보이지 않고, 되살릴 수 있어요`,
      )
    )
      return;
    void action.run(
      lesson.id,
      () =>
        api('PATCH', `/api/lessons/${lesson.id}`, {
          status: retire ? 'retired' : 'active',
          version: lesson.version,
        }),
      {
        done: `${lesson.name} ${retire ? '내림' : '되살림'}`,
        reload: lessons.reload,
        conflict: CONFLICT,
      },
    );
  }

  function write(body: { skill: string; body: string }) {
    void action.run('write', () => api('POST', '/api/lessons', body), {
      done: '교훈 추가',
      reload: lessons.reload,
    });
  }

  const row = (l: Lesson) => (
    <li key={l.id} className="item">
      <div className="item-main">
        <b>
          {l.name} {l.body}
        </b>
        <small>
          {STATUS[l.status] ?? l.status} · {l.byOwner ? '관리자' : `에이전트 ${l.seen}번`} · 도움{' '}
          {l.helpful} · 해로움 {l.harmful}
          {l.harmful > l.helpful ? ' · 해로움이 더 많음' : ''}
          {l.retiredAt ? ` · 내림 ${when(l.retiredAt)}` : ` · ${when(l.createdAt)}`}
          {l.replacedBy
            ? ` · ${list?.find((x) => x.id === l.replacedBy)?.name ?? '새 줄'}로 바뀜`
            : ''}
        </small>
      </div>
      <button
        type="button"
        className="ghost"
        disabled={action.busy !== null}
        onClick={() => flip(l)}
      >
        {l.status === 'retired' ? '되살리기' : '내리기'}
      </button>
    </li>
  );

  return (
    <section className="panel" aria-labelledby="lessons-title">
      <div className="sec-title flat">
        <h2 id="lessons-title">교훈</h2>
      </div>
      <p className="note">
        스킬에 붙는 한 줄. 쓰는 줄은 그 스킬의 "## 교훈"으로 함께 실리고, 검토를 통과하면 도움 ·
        수정 요청을 받으면 해로움으로 세요. 에이전트가 낸 줄은 해로움이 3번 쌓이고 도움보다 많으면
        저절로 내려요.
      </p>
      {(lessons.error ?? action.problem) && (
        <p className="error">{lessons.error ?? action.problem}</p>
      )}
      <LessonForm skills={skills} busy={action.busy !== null} onSubmit={write} />
      {list === undefined ? (
        !lessons.error && <p className="label-mono loading">불러오는 중…</p>
      ) : live.length === 0 ? (
        <p className="rows-empty">아직 교훈 없음</p>
      ) : (
        <ul className="list" aria-label="쓰는 교훈 · 후보">
          {live.map(row)}
        </ul>
      )}
      {retired.length > 0 && (
        <details>
          <summary>내린 교훈 {retired.length}</summary>
          <ul className="list" aria-label="내린 교훈">
            {retired.map(row)}
          </ul>
        </details>
      )}
    </section>
  );
}
