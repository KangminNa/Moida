import { useCallback, useEffect, useState } from 'react';
import { AddPersonSheet } from './AddPersonSheet';
import { PersonSheet } from './PersonSheet';
import {
  ago,
  chipsOf,
  type Filter,
  type PeoplePage,
  queryOf,
  STATE,
  type Target,
} from './people-labels';
import type { Act } from './SheetParts';

// 메일 알림 › 사람 탭 (2026-12-01, docs/이메일.md "사람 탭"): 모든 앱 · 받는 사람 목록의 구독자와 회원을 사람마다 한 줄로.
// 거르기는 서버(/api/p/email/people), 줄을 누르면 옆 시트에서 주소 바꾸기 · 받는 것 · 끊기 · 더하기 · 지우기.
// 주소는 관리자(콘솔)에게만 보인다 (원칙 8)

type Reply = { ok: true; data: unknown } | { ok: false; message: string };
type Call = (method: string, path: string, body?: object) => Promise<Reply>;
type Open = { add: true } | { key: string } | null;

const LOOK = { on: '', wait: ' on', off: ' off' } as const;

export function PeopleTab({ call, notify }: { call: Call; notify: (text: string) => void }) {
  const [filter, setFilter] = useState<Filter>({ kind: '', target: '', state: '', q: '' });
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PeoplePage | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [targets, setTargets] = useState<Target[]>([]);
  const [open, setOpen] = useState<Open>(null);

  const load = useCallback(async () => {
    const reply = await call('GET', `people?${queryOf(filter, page)}`);
    if (!reply.ok) return setProblem(reply.message);
    setProblem(null);
    setData(reply.data as PeoplePage);
  }, [call, filter, page]);

  useEffect(() => {
    void load();
  }, [load]);

  // 받는 곳: 공개 앱(코어의 앱 목록) + 받는 사람 목록
  useEffect(() => {
    void Promise.all([call('GET', '/api/apps'), call('GET', 'lists')]).then(([apps, lists]) => {
      const a = apps.ok ? (apps.data as { apps: { id: string; name: string }[] }).apps : [];
      const l = lists.ok ? (lists.data as { lists: { id: string; name: string }[] }).lists : [];
      setTargets([
        ...a.map((x) => ({ key: `app:${x.id}`, kind: 'app' as const, id: x.id, name: x.name })),
        ...l.map((x) => ({ key: `list:${x.id}`, kind: 'list' as const, id: x.id, name: x.name })),
      ]);
    });
  }, [call]);

  const act: Act = async (path, body, done, ask) => {
    if (ask && !window.confirm(ask)) return false;
    const reply = await call('POST', path, body);
    if (!reply.ok) {
      notify(reply.message);
      return false;
    }
    notify(done);
    await load();
    return true;
  };
  const set = (key: keyof Filter, value: string) => {
    setFilter((f) => ({ ...f, [key]: value }));
    setPage(1);
  };
  const person = open && 'key' in open ? data?.people.find((p) => p.key === open.key) : undefined;
  const c = data?.counts;

  return (
    <section className="stack" aria-label="사람">
      {c && (
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <span className="pill">전체 {c.all}</span>
          <span className="pill">구독자 {c.subscriber}</span>
          <span className="pill">회원 {c.member}</span>
          <span className="pill on">확인 기다림 {c.pending}</span>
          <span className="pill off">해지 {c.off}</span>
        </div>
      )}
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <input
          className="input"
          style={{ flex: '1 1 200px' }}
          placeholder="주소 · 이름 찾기"
          value={filter.q}
          aria-label="찾기"
          onChange={(e) => set('q', e.target.value)}
        />
        <select
          className="input"
          value={filter.kind}
          aria-label="종류"
          onChange={(e) => set('kind', e.target.value)}
        >
          <option value="">구독자 + 회원</option>
          <option value="subscriber">구독자</option>
          <option value="member">회원</option>
        </select>
        <select
          className="input"
          value={filter.target}
          aria-label="앱 · 목록"
          onChange={(e) => set('target', e.target.value)}
        >
          <option value="">모든 앱 · 목록</option>
          {targets.map((t) => (
            <option key={t.key} value={t.key}>
              {t.kind === 'list' ? `목록 · ${t.name}` : t.name}
            </option>
          ))}
          <option value="account">가입자 소식</option>
        </select>
        <select
          className="input"
          value={filter.state}
          aria-label="상태"
          onChange={(e) => set('state', e.target.value)}
        >
          <option value="">모든 상태</option>
          <option value="active">받는 중</option>
          <option value="pending">확인 기다림</option>
          <option value="off">해지</option>
        </select>
        <button type="button" className="cta" onClick={() => setOpen({ add: true })}>
          사람 더하기
        </button>
      </div>
      {problem && <p className="error">{problem}</p>}
      {!data ? (
        <p className="note">불러오는 중</p>
      ) : data.people.length === 0 ? (
        <p className="note">맞는 사람이 없어요</p>
      ) : (
        <ul className="list">
          {data.people.map((p) => (
            <li key={p.key} className="list-cell">
              <button
                type="button"
                className="text-button"
                style={{ width: '100%', textAlign: 'left' }}
                onClick={() => setOpen({ key: p.key })}
              >
                <span className="row" style={{ alignItems: 'baseline', flexWrap: 'wrap' }}>
                  <b>{p.name ?? p.address ?? '이름 없음'}</b>
                  {p.name && p.address && <small className="note">{p.address}</small>}
                  <span className={p.kind === 'member' ? 'pill on' : 'pill'}>
                    {p.kind === 'member' ? '회원' : '구독자'}
                  </span>
                  <small className="note" style={{ marginLeft: 'auto' }}>
                    {STATE[p.state]}
                    {p.moving ? ' · 주소 바꾸기 기다림' : ''}
                    {p.lastMailAt ? ` · 마지막 메일 ${ago(p.lastMailAt)}` : ''}
                  </small>
                </span>
                <span className="row" style={{ flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
                  {p.lines.flatMap(chipsOf).map((chip) => (
                    <span key={chip.text} className={`pill${LOOK[chip.look]}`}>
                      {chip.text}
                    </span>
                  ))}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {data && data.pages > 1 && (
        <div className="row" style={{ alignItems: 'center' }}>
          <small className="note">
            {data.page} / {data.pages}쪽 · {data.total}명
          </small>
          <button
            type="button"
            className="ghost"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            이전
          </button>
          <button
            type="button"
            className="ghost"
            disabled={page >= data.pages}
            onClick={() => setPage(page + 1)}
          >
            다음
          </button>
        </div>
      )}
      {person && (
        <PersonSheet
          key={person.key}
          person={person}
          targets={targets}
          act={act}
          onClose={() => setOpen(null)}
        />
      )}
      {open && 'add' in open && (
        <AddPersonSheet targets={targets} act={act} onClose={() => setOpen(null)} />
      )}
    </section>
  );
}
