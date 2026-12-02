import { useCallback, useEffect, useState } from 'react';

// 앱 소식 메일 (2026-12-01, 일 › 메일 구독): 앱마다 받는 사람 수 · 하루 한도 · 보내지 않는 시간대 · 보내는 이름 · 새 글마다 소식,
// 오늘 만든 수와 최근 소식. 보내기는 위 "보낼 소식" 목록에서 (함수가 남긴 것) · 대화의 결과 카드에서 (에이전트가 쓴 것).
// 받는 사람의 주소는 서버가 보여 주지 않는다 (수만)

type Reply = { ok: true; data: unknown } | { ok: false; message: string };
type Call = (method: string, path: string, body?: object) => Promise<Reply>;
type App = { id: string; name: string };
type AppMail = {
  dailyMax: number;
  quietFrom: number | null;
  quietTo: number | null;
  timeZone: string;
  senderName: string | null;
  postNotices: boolean;
  audience: { subscribers: number; members: number; total: number };
  today: number;
};
type Draft = {
  daily: string;
  from: string;
  to: string;
  zone: string;
  sender: string;
  posts: boolean;
};

const hour = (v: string) => (v === '' ? null : Number(v));
const HOURS = Array.from({ length: 24 }, (_, h) => h);

function draftOf(m: AppMail): Draft {
  return {
    daily: String(m.dailyMax),
    from: m.quietFrom === null ? '' : String(m.quietFrom),
    to: m.quietTo === null ? '' : String(m.quietTo),
    zone: m.timeZone,
    sender: m.senderName ?? '',
    posts: m.postNotices,
  };
}

export function AppMailBox({ call, notify }: { call: Call; notify: (text: string) => void }) {
  const [apps, setApps] = useState<App[]>([]);
  const [app, setApp] = useState('');
  const [mail, setMail] = useState<AppMail | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    call('GET', '/api/apps').then((reply) => {
      if (!reply.ok) return notify(reply.message);
      const list = (reply.data as { apps: App[] }).apps;
      setApps(list);
      if (list[0]) setApp(list[0].id);
    });
  }, [call, notify]);

  const load = useCallback(async () => {
    if (!app) return;
    const reply = await call('GET', `apps/${app}/mail`);
    if (!reply.ok) return notify(reply.message);
    const m = reply.data as AppMail;
    setMail(m);
    setDraft(draftOf(m));
  }, [app, call, notify]);

  useEffect(() => {
    load();
  }, [load]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!draft) return;
    setBusy(true);
    const reply = await call('POST', `apps/${app}/mail`, {
      daily_max: Number(draft.daily),
      quiet_from: hour(draft.from),
      quiet_to: hour(draft.to),
      time_zone: draft.zone,
      sender_name: draft.sender.trim() || null,
      post_notices: draft.posts,
    });
    setBusy(false);
    if (!reply.ok) return notify(reply.message);
    notify('저장했어요');
    load();
  }

  if (apps.length === 0) return null;
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  return (
    <section aria-label="앱 소식 메일">
      <b>앱 소식 메일</b>
      <p className="note">
        앱 함수의 broadcast가 남긴 소식은 위 목록에서 보내기를, 에이전트가 쓴 소식은 대화의 결과
        카드에서 승인해야 나가요
      </p>
      <select className="input" value={app} onChange={(e) => setApp(e.target.value)}>
        {apps.map((a) => (
          <option key={a.id} value={a.id}>
            {a.name}
          </option>
        ))}
      </select>
      {mail && draft && (
        <form className="stack" onSubmit={save}>
          <p className="note">
            받는 사람 {mail.audience.total}명 (구독자 {mail.audience.subscribers} · 소식 받는 회원{' '}
            {mail.audience.members}, 같은 주소는 한 통) · 오늘 {mail.today}/{mail.dailyMax}통
          </p>
          <label className="field">
            <span>하루에 보내는 소식</span>
            <select
              className="input"
              value={draft.daily}
              onChange={(e) => set({ daily: e.target.value })}
            >
              {[1, 2, 3].map((n) => (
                <option key={n} value={n}>
                  {n}통
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>보내지 않는 시간대 (그 사이에 보내면 끝나는 시각에 나가요)</span>
            <span>
              <select
                className="input"
                value={draft.from}
                onChange={(e) => set({ from: e.target.value })}
              >
                <option value="">없음</option>
                {HOURS.map((h) => (
                  <option key={h} value={h}>
                    {h}시부터
                  </option>
                ))}
              </select>
              <select
                className="input"
                value={draft.to}
                onChange={(e) => set({ to: e.target.value })}
              >
                <option value="">없음</option>
                {HOURS.map((h) => (
                  <option key={h} value={h}>
                    {h}시까지
                  </option>
                ))}
              </select>
            </span>
          </label>
          <label className="field">
            <span>시간대</span>
            <input
              className="input"
              value={draft.zone}
              onChange={(e) => set({ zone: e.target.value })}
            />
          </label>
          <label className="field">
            <span>보내는 이름 (비우면 앱 이름)</span>
            <input
              className="input"
              maxLength={50}
              value={draft.sender}
              onChange={(e) => set({ sender: e.target.value })}
            />
          </label>
          <label className="member-check">
            <input
              type="checkbox"
              checked={draft.posts}
              onChange={(e) => set({ posts: e.target.checked })}
            />
            <span>새 글이 공개될 때마다 소식 만들기 (매일 요약을 보내는 앱이면 꺼요)</span>
          </label>
          <button type="submit" className="button" disabled={busy}>
            {busy ? '저장 중' : '저장'}
          </button>
        </form>
      )}
    </section>
  );
}
