'use client';

import { useEffect, useState } from 'react';

// 구독자 탭의 메일 쓰기 (2026-12-01): 제목 · 본문(마크다운) · 이 앱의 최근 공개 글 골라 넣기 → "N명에게 보냅니다" → [보내기].
// 관리자가 [보내기]를 누른 것이 승인이다 (원칙 7). 받는 사람은 구독 중인 사람만 (해지 · 확인 대기는 서버가 뺀다).
// 메일마다 그만 받기 · 받는 것 바꾸기 링크가 붙는다

type Call = (
  method: string,
  path: string,
  body?: object,
) => Promise<{ ok: true; data: unknown } | { ok: false; message: string }>;

/** 누구에게: 고른 사람(ids)이나 거른 조건(filter) */
export type Target = {
  ids?: string[];
  filter?: { kind: string; state: string; gets: string; q: string };
  label: string;
};
type Post = { id: string; title: string };
type Count = { picked: number; receivers: number; skipped: number };

function selection(t: Target): object {
  if (t.ids) return { ids: t.ids };
  const f = t.filter ?? { kind: '', state: '', gets: '', q: '' };
  return {
    filter: Object.fromEntries(Object.entries(f).filter(([, v]) => v !== '')),
  };
}

export function SubscriberMail({
  call,
  notify,
  appId,
  appName,
  target,
  direct,
  onClose,
}: {
  call: Call;
  notify: (text: string) => void;
  appId: string;
  appName: string;
  target: Target;
  direct: { max: number; today: number } | null;
  onClose: (sent: boolean) => void;
}) {
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [posts, setPosts] = useState<Post[]>([]);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [count, setCount] = useState<Count | null>(null);
  const [busy, setBusy] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());

  useEffect(() => {
    void call('GET', `/api/posts?status=published&app=${appId}`).then((reply) => {
      if (reply.ok) setPosts(((reply.data as { posts: Post[] }).posts ?? []).slice(0, 20));
    });
    void call('POST', `apps/${appId}/direct/count`, selection(target)).then((reply) => {
      if (reply.ok) setCount(reply.data as Count);
      else notify(reply.message);
    });
  }, [call, appId, target, notify]);

  const pick = (id: string) =>
    setChosen((now) =>
      now.includes(id) ? now.filter((p) => p !== id) : now.length < 10 ? [...now, id] : now,
    );
  const left = direct ? direct.max - direct.today : null;

  async function send() {
    if (!count || count.receivers === 0) return;
    if (
      !window.confirm(
        `${count.receivers}명에게 "${subject}"을(를) 보낼까요? 보낸 메일은 되돌리지 못해요`,
      )
    )
      return;
    setBusy(true);
    const reply = await call('POST', `apps/${appId}/direct`, {
      request_id: requestId,
      subject,
      body,
      posts: posts.filter((p) => chosen.includes(p.id)).map((p) => ({ id: p.id, title: p.title })),
      ...selection(target),
    });
    setBusy(false);
    if (!reply.ok) return notify(reply.message);
    notify(`${(reply.data as { total: number }).total}명에게 보내기 시작했어요`);
    onClose(true);
  }

  return (
    <section className="stack" aria-label="메일 쓰기">
      <p>
        <button type="button" className="ghost small" onClick={() => onClose(false)}>
          ← 구독자
        </button>
      </p>
      <b>
        {appName} · {target.label}에게 메일
      </b>
      <label className="field">
        <span>제목</span>
        <input
          className="input"
          maxLength={150}
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
        />
      </label>
      <label className="field">
        <span>본문</span>
        <textarea
          className="input"
          rows={10}
          maxLength={20000}
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
        <small>
          마크다운 (제목 · 굵게 · 목록 · 링크). 앞에 [{appName}]이 붙고 끝에 그만 받기 링크가 붙어요
        </small>
      </label>
      {posts.length > 0 && (
        <fieldset className="field">
          <legend>최근 공개 글 넣기 (10개까지, 본문 끝에 링크로)</legend>
          {posts.map((p) => (
            <label key={p.id}>
              <input type="checkbox" checked={chosen.includes(p.id)} onChange={() => pick(p.id)} />{' '}
              {p.title || '제목 없음'}
            </label>
          ))}
        </fieldset>
      )}
      <p className="note">
        {count === null
          ? '받는 사람을 세는 중…'
          : `${count.receivers}명에게 보냅니다${count.skipped > 0 ? ` (해지 · 확인 대기 · 주소 없는 ${count.skipped}명은 빠져요)` : ''}`}
        {left !== null && ` · 오늘 남은 직접 보내기 ${left}통`}
      </p>
      <div className="row">
        <button
          type="button"
          className="cta"
          disabled={
            busy || !subject.trim() || !body.trim() || !count || count.receivers === 0 || left === 0
          }
          onClick={send}
        >
          보내기
        </button>
      </div>
    </section>
  );
}
