'use client';

import { useState } from 'react';
import { useAppCode } from '../../../_blog/live';
import type { AdminApp, AppCode } from '../../../_blog/types';
import type { AppTableList } from '../../../_community/types';
import { api } from '../../../_lib/client-api';
import { useLiveValue } from '../../../_lib/use-live';

type Version = AppCode['versions'][number];
type Report = NonNullable<Version['qa']>;

const RESULTS: Record<Report['features'][number]['result'], string> = {
  passed: '통과',
  denied_ok: '거절됨 (기대대로)',
  failed: '실패',
  untested: '확인 못 함',
};
const WHO: Record<Report['features'][number]['who'], string> = {
  member: '회원',
  visitor: '방문자',
  admin: '관리자',
};
const STATUS: Record<Report['status'], string> = {
  passed: '모두 통과',
  partial: '일부 확인 못 함',
  failed: '떨어짐',
};
/** 앱의 버전이 바뀌면 표 · 줄 수가 바뀐다 */
const TOPICS: readonly string[] = ['blog.app_code.*'];

// 앱 관리 › QA (2026-11-29, docs/스토어.md 16장): AI가 만든 버전마다 러너가 본 앱 QA.
// 기능 목록 · 기능마다 데이터 길(직접 쓰기 · 앱 함수) · 결과, 바뀐 파일, 찾은 문제, 선언한 표와 지금 줄 수(데이터를 넣었는지).
// 읽기만 한다: QA는 러너가 만들 때 돌리고, 결과는 그 버전에 남는다
export function AppQaTab({ app }: { app: AdminApp }) {
  const code = useAppCode(app.id);
  const tables = useLiveValue(
    `app-tables:${app.id}`,
    () => api<AppTableList>('GET', `/api/community/admin/${app.id}/data`),
    TOPICS,
  );
  const [picked, setPicked] = useState<number | null>(null);
  const checked = (code.data?.versions ?? []).filter((v) => v.qa !== null);
  const version = checked.find((v) => v.seq === picked) ?? checked[0] ?? null;
  const problem = code.error ?? tables.error;

  if (!code.data)
    return problem ? (
      <p className="error">{problem}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  if (version === null || version.qa === null)
    return (
      <p className="rows-empty">
        QA 기록 없음 · AI가 앱 코드를 고치면 러너가 기능마다 눌러 보고 여기에 남겨요
      </p>
    );

  const qa = version.qa;
  const counts = new Map((tables.data?.tables ?? []).map((t) => [t.name, t.rows]));
  return (
    <section className="stack" aria-label="QA">
      {problem && <p className="error">{problem}</p>}
      {checked.length > 1 && (
        <nav className="row" aria-label="버전">
          {checked.map((v) => (
            <button
              key={v.seq}
              type="button"
              className="chip"
              aria-pressed={v.seq === version.seq}
              onClick={() => setPicked(v.seq)}
            >
              버전 {v.seq}
            </button>
          ))}
        </nav>
      )}
      <p>
        <b>버전 {version.seq}</b> · {qa.summary} ·{' '}
        <span className={qa.status === 'passed' ? 'pill on' : 'pill'}>{STATUS[qa.status]}</span>
      </p>
      {qa.features.length > 0 && (
        <ul className="list" aria-label="기능">
          {qa.features.map((f) => (
            <li key={f.id} className="list-cell">
              <div className="item-main">
                <b>{f.name}</b>
                <small>
                  {WHO[f.who]} · {f.data || '쓰기 확인 없음'}
                  {f.detail && ` · ${f.detail}`}
                  {f.stubbed && f.stubbed.length > 0 && ` · 테스트용 응답: ${f.stubbed.join(', ')}`}
                </small>
              </div>
              <span className={f.result === 'failed' ? 'pill strong' : 'pill'}>
                {RESULTS[f.result]}
              </span>
            </li>
          ))}
        </ul>
      )}
      {qa.afterDeploy && qa.afterDeploy.length > 0 && (
        <ul className="list" aria-label="배포 뒤 확인할 것">
          {qa.afterDeploy.map((item) => (
            <li key={item} className="list-cell">
              <small>배포 뒤 확인할 것 · {item}</small>
            </li>
          ))}
        </ul>
      )}
      <p className="note">
        바뀐 파일: {qa.files.summary}
        {qa.files.removed.length > 0 && ` (지운 파일: ${qa.files.removed.join(', ')})`}
      </p>
      {qa.tables.length > 0 && (
        <ul className="list" aria-label="데이터">
          {qa.tables.map((t) => (
            <li key={t.name} className="list-cell">
              <div className="item-main">
                <b>{t.name}</b>
                <small>
                  읽기 {t.read} · 쓰기 {t.write}
                </small>
              </div>
              <span className="pill">
                {counts.has(t.name) ? `지금 ${counts.get(t.name)?.toLocaleString()}줄` : '표 없음'}
              </span>
            </li>
          ))}
        </ul>
      )}
      {qa.findings.length > 0 && (
        <ul className="list" aria-label="찾은 것">
          {qa.findings.map((f) => (
            <li key={f.text} className="list-cell">
              <small>
                {f.level === 'error' ? '고칠 것' : '참고'} · {f.text}
              </small>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
