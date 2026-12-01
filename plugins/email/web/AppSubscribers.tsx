'use client';

import { useCallback, useEffect, useState } from 'react';
import { SubscriberMail, type Target } from './SubscriberMail';
import {
  day,
  type Filter,
  GETS,
  type Gets,
  MAIL_KIND,
  type Mail,
  type PeoplePage,
  type Person,
  SENT,
  STATE,
} from './subscriber-labels';

// 앱 관리 › 구독자 탭 (2026-12-01, 플러그인 email의 app.tab): 이 앱의 받는 사람(방문자 구독자 + 회원)을 한 목록으로.
//   거르기(종류 · 상태 · 받는 것) · 주소 · 이름 찾기 · 쪽 나누기. 받는 것 끄기는 바로, 켜기는 그 사람에게 확인 메일(본인이 골라야 켜짐).
//   삭제: 구독자는 줄 · 주소를 지우고, 회원은 메일 받기만 끈다. 한 명 · 고른 사람 · 거른 결과 전체에게 메일 쓰기.
// 화면은 react와 이 폴더만 가져온다. 서버는 props의 call로 (/api/p/email/…)

type Call = (
  method: string,
  path: string,
  body?: object,
) => Promise<{ ok: true; data: unknown } | { ok: false; message: string }>;
type Props = { call: Call; notify: (text: string) => void; appId: string; appName: string };

export default function AppSubscribers({ call, notify, appId, appName }: Props) {
  const [filter, setFilter] = useState<Filter>({ kind: '', state: '', gets: '', q: '' });
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PeoplePage | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [history, setHistory] = useState<{ id: string; mails: Mail[] } | null>(null);
  const base = `apps/${appId}`;

  const query = useCallback(() => {
    const q = new URLSearchParams({ page: String(page) });
    for (const [k, v] of Object.entries(filter)) if (v) q.set(k, v);
    return q.toString();
  }, [filter, page]);

  const load = useCallback(async () => {
    const reply = await call('GET', `${base}/people?${query()}`);
    if (!reply.ok) return setProblem(reply.message);
    setProblem(null);
    setData(reply.data as PeoplePage);
  }, [call, base, query]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(key: string, path: string, body: object, done: string, ask?: string) {
    if (ask && !window.confirm(ask)) return;
    setBusy(key);
    const reply = await call('POST', path, body);
    setBusy(null);
    if (!reply.ok) return notify(reply.message);
    notify(done);
    await load();
  }

  function flip(p: Person, what: Gets) {
    const on = p.gets[what];
    if (on)
      return act(
        `${p.id}:${what}`,
        `${base}/people/${p.id}`,
        { [what]: false },
        `${GETS[what]} 끔`,
        `${p.name ?? p.address}의 ${GETS[what]}을 끌까요? 아직 보내지 않은 것도 보내지 않아요`,
      );
    if (what === 'notify') return notify('회원 알림은 회원이 앱의 내 정보에서 켜요');
    return act(
      `${p.id}:${what}`,
      `${base}/people/${p.id}`,
      { [what]: true },
      '확인 메일을 보내요. 그 사람이 고르면 켜져요',
      `${p.address}에게 ${GETS[what]} 받기를 묻는 메일을 보낼까요? 그 사람이 메일에서 골라야 켜져요`,
    );
  }

  async function mails(p: Person) {
    if (history?.id === p.id) return setHistory(null);
    const reply = await call('GET', `${base}/people/${p.id}/mails`);
    if (!reply.ok) return notify(reply.message);
    setHistory({ id: p.id, mails: (reply.data as { mails: Mail[] }).mails });
  }

  const set = (key: keyof Filter, value: string) => {
    setFilter((f) => ({ ...f, [key]: value }));
    setPage(1);
    setPicked([]);
  };
  const toggle = (id: string) =>
    setPicked((now) => (now.includes(id) ? now.filter((p) => p !== id) : [...now, id]));

  if (target)
    return (
      <SubscriberMail
        call={call}
        notify={notify}
        appId={appId}
        appName={appName}
        target={target}
        direct={data?.direct ?? null}
        onClose={(sent) => {
          setTarget(null);
          if (sent) setPicked([]);
          void load();
        }}
      />
    );

  return (
    <section className="stack" aria-label="구독자">
      <p className="note">
        {appName}의 메일을 받는 사람이에요. 받는 것 끄기는 바로, 켜기는 그 사람에게 확인 메일이 가고
        본인이 골라야 켜져요. 앱 소식 받기를 끈 회원은 회원 탭에서 봐요
      </p>
      {problem && <p className="error">{problem}</p>}
      {data && (
        <p className="label-mono">
          전체 {data.counts.all} · 구독 중 {data.counts.active} · 확인 대기 {data.counts.pending} ·
          해지 {data.counts.off} · 오늘 직접 보냄 {data.direct.today}/{data.direct.max}
        </p>
      )}
      <div className="row">
        <select
          className="input"
          value={filter.kind}
          onChange={(e) => set('kind', e.target.value)}
          aria-label="종류"
        >
          <option value="">모든 종류</option>
          <option value="subscriber">구독자</option>
          <option value="member">회원</option>
        </select>
        <select
          className="input"
          value={filter.state}
          onChange={(e) => set('state', e.target.value)}
          aria-label="상태"
        >
          <option value="">모든 상태</option>
          {Object.entries(STATE).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <select
          className="input"
          value={filter.gets}
          onChange={(e) => set('gets', e.target.value)}
          aria-label="받는 것"
        >
          <option value="">받는 것 모두</option>
          {Object.entries(GETS).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
        <input
          className="input"
          type="search"
          placeholder="주소 · 이름 찾기"
          maxLength={100}
          value={filter.q}
          onChange={(e) => set('q', e.target.value)}
        />
      </div>
      {data && (
        <div className="row">
          <button
            type="button"
            className="cta small"
            disabled={picked.length === 0}
            onClick={() => setTarget({ ids: [...picked], label: `고른 ${picked.length}명` })}
          >
            고른 {picked.length}명에게 메일
          </button>
          <button
            type="button"
            className="ghost small"
            disabled={data.total === 0}
            onClick={() => setTarget({ filter, label: `거른 결과 ${data.total}명` })}
          >
            거른 결과 {data.total}명에게 메일
          </button>
        </div>
      )}
      {!data && !problem && <p className="label-mono loading">불러오는 중…</p>}
      {data && data.people.length === 0 && <p className="rows-empty">받는 사람이 없어요</p>}
      {data && data.people.length > 0 && (
        <ul className="list">
          {data.people.map((p) => (
            <li key={p.id} className="panel stack">
              <div className="row">
                <input
                  type="checkbox"
                  aria-label="고르기"
                  checked={picked.includes(p.id)}
                  onChange={() => toggle(p.id)}
                />
                <b>{p.name ?? p.address ?? '회원'}</b>
                {p.name && p.address && <span className="muted">{p.address}</span>}
                <span className="label-mono">
                  {p.kind === 'member' ? '회원' : '구독자'} · {STATE[p.state]}
                </span>
              </div>
              <div className="row">
                {(Object.keys(GETS) as Gets[]).map((g) => (
                  <button
                    key={g}
                    type="button"
                    className="chip"
                    aria-pressed={p.gets[g]}
                    disabled={
                      busy !== null || p.state === 'pending' || (g !== 'notify' && !p.address)
                    }
                    onClick={() => flip(p, g)}
                  >
                    {GETS[g]} {p.gets[g] ? '켜짐' : p.asked.includes(g) ? '확인 기다림' : '꺼짐'}
                  </button>
                ))}
              </div>
              <small className="note">
                가입 {day(p.createdAt)} · 마지막 받은 메일{' '}
                {p.lastMailAt ? day(p.lastMailAt) : '없음'}
              </small>
              <div className="row">
                <button
                  type="button"
                  className="text-button"
                  disabled={p.state !== 'active' || !p.address}
                  onClick={() => setTarget({ ids: [p.id], label: p.name ?? p.address ?? '한 명' })}
                >
                  메일 쓰기
                </button>
                <button type="button" className="text-button" onClick={() => mails(p)}>
                  받은 메일
                </button>
                <button
                  type="button"
                  className="text-button"
                  disabled={busy !== null}
                  onClick={() =>
                    act(
                      `remove:${p.id}`,
                      `${base}/people/${p.id}/remove`,
                      {},
                      '지웠어요',
                      p.kind === 'member'
                        ? `${p.name ?? '이 회원'}의 이 앱 메일 받기를 모두 끌까요? 회원은 그대로예요`
                        : `${p.address}의 구독을 지울까요? 주소도 바로 지워요`,
                    )
                  }
                >
                  삭제
                </button>
              </div>
              {history?.id === p.id && (
                <ul className="list">
                  {history.mails.length === 0 && <li className="rows-empty">받은 메일 없음</li>}
                  {history.mails.map((m) => (
                    <li key={`${m.createdAt}:${m.title}`}>
                      {MAIL_KIND[m.kind] ?? m.kind} · {m.title} · {SENT[m.status] ?? m.status} ·{' '}
                      {day(m.at ?? m.createdAt)}
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
      {data && data.pages > 1 && (
        <div className="row">
          <button
            type="button"
            className="ghost small"
            disabled={page <= 1}
            onClick={() => setPage(page - 1)}
          >
            앞 쪽
          </button>
          <span className="label-mono">
            {data.page} / {data.pages}
          </span>
          <button
            type="button"
            className="ghost small"
            disabled={page >= data.pages}
            onClick={() => setPage(page + 1)}
          >
            다음 쪽
          </button>
        </div>
      )}
    </section>
  );
}
