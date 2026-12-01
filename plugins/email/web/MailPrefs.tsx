'use client';

import { useEffect, useState } from 'react';

// 받는 것 바꾸기 (2026-12-01, 메일의 "받는 것 바꾸기" 링크 · 관리자가 켜자고 한 확인 메일 → 스토어의 ?mail=prefs&token=…).
// 앱마다 새 글 소식 · 앱 소식을 본인이 켜고 끈다. 관리자가 켜자고 한 것은 "요청" 표시만 하고, 여기서 저장해야 켜진다.
// 링크를 여는 것만으로는 바뀌지 않는다 (메일 보안 검사기가 미리 열어도 그대로). 모두 끊기는 메일의 그만 받기 링크

type App = {
  id: string;
  app: string;
  member: boolean;
  confirmed: boolean;
  posts: boolean;
  news: boolean;
  asked: string[];
};

async function request(
  method: string,
  path: string,
  body?: object,
): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  try {
    const res = await fetch(`/api/p/email/${path}`, {
      method,
      headers: body ? { 'content-type': 'application/json' } : {},
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { ok: res.ok, data: (await res.json().catch(() => ({}))) as Record<string, unknown> };
  } catch {
    return { ok: false, data: { message: '서버에 닿지 못했어요' } };
  }
}

const said = (data: Record<string, unknown>) =>
  typeof data.message === 'string' ? data.message : '못 했어요';

export function MailPrefs({ token }: { token: string }) {
  const [apps, setApps] = useState<App[] | null>(null);
  const [answer, setAnswer] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void request('GET', `prefs/${token}`).then(({ ok, data }) => {
      if (!ok) return setAnswer(said(data));
      setApps(
        ((data.apps as App[]) ?? []).map((a) => ({
          ...a,
          posts: a.posts || a.asked.includes('posts'),
          news: a.news || a.asked.includes('news'),
        })),
      );
    });
  }, [token]);

  const set = (id: string, key: 'posts' | 'news', on: boolean) =>
    setApps((now) => (now ?? []).map((a) => (a.id === id ? { ...a, [key]: on } : a)));

  async function save() {
    setBusy(true);
    for (const a of apps ?? []) {
      if (!a.confirmed) continue;
      const { ok, data } = await request('POST', `prefs/${token}`, {
        id: a.id,
        posts: a.posts,
        news: a.news,
      });
      if (!ok) {
        setBusy(false);
        return setAnswer(said(data));
      }
    }
    setBusy(false);
    setAnswer('저장했어요. 고른 것만 메일로 받아요');
  }

  return (
    <section className="store-section store-mail-link" aria-live="polite">
      <h2>받는 것 바꾸기</h2>
      {answer && <p>{answer}</p>}
      {!answer && apps === null && <p className="store-desc">불러오는 중…</p>}
      {!answer && apps && (
        <>
          <p className="store-desc">
            앱마다 받을 메일을 골라요. 관리자가 켜자고 한 것은 미리 골라 두었어요. 저장해야 바뀌어요
          </p>
          {apps.map((a) => (
            <fieldset key={a.id} className="store-chips">
              <legend>{a.app}</legend>
              {!a.confirmed && <p className="store-desc">구독 확인 메일의 단추부터 눌러요</p>}
              <label className={a.posts ? 'on' : ''}>
                <input
                  type="checkbox"
                  disabled={!a.confirmed}
                  checked={a.posts}
                  onChange={(e) => set(a.id, 'posts', e.target.checked)}
                />
                새 글 소식{a.asked.includes('posts') ? ' (요청)' : ''}
              </label>
              <label className={a.news ? 'on' : ''}>
                <input
                  type="checkbox"
                  disabled={!a.confirmed}
                  checked={a.news}
                  onChange={(e) => set(a.id, 'news', e.target.checked)}
                />
                앱 소식{a.asked.includes('news') ? ' (요청)' : ''}
              </label>
            </fieldset>
          ))}
          <button type="button" className="store-open cta" disabled={busy} onClick={save}>
            저장
          </button>
        </>
      )}
    </section>
  );
}
