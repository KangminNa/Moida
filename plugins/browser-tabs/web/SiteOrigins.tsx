import { type FormEvent, useState } from 'react';
import type { Props, Site } from './browser-types';

// 사이트의 허용 출처 고치기 (2026-11-29). 사이트의 화면이 다른 출처(CDN)의 스크립트 · 그림을 쓰면 그 출처도 허용해야 화면이 그려진다.
// 일이 막힌 출처를 만나면 승인으로도 더한다(browser.site.origins): 그 요청은 "승인 기다림"으로 보인다.

const originsOf = (text: string): string[] =>
  text
    .split(/[\s,]+/)
    .map((o) => o.trim())
    .filter(Boolean);

export function SiteOrigins({
  site,
  call,
  notify,
  onSaved,
}: Props & { site: Site; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);

  function open() {
    setText(site.origins.join(' '));
    setEditing(true);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    const reply = await call('PATCH', `sites/${site.id}`, {
      version: site.version,
      origins: originsOf(text),
    });
    setBusy(false);
    if (!reply.ok) return notify(reply.message);
    setEditing(false);
    notify('허용 출처를 고쳤어요');
    onSaved();
  }

  const asked = site.askedOrigins ?? [];
  return (
    <div className="stack">
      <span className="label-mono">
        {site.startUrl} · 허용 {site.origins.join(', ')}
      </span>
      {asked.length > 0 && <p className="note">승인 기다림: {asked.join(', ')}</p>}
      {editing ? (
        <form className="stack" onSubmit={save}>
          <label className="field">
            <span>허용 출처 (여럿이면 띄어 쓰기, 10개까지)</span>
            <input
              className="input"
              required
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
          <p className="note">
            화면이 비면 그 사이트가 파일을 받는 출처(예: CDN)를 더해요. 하위 도메인이 많으면
            https://*.도메인 한 줄로 (*.com · *.co.kr · *.github.io 같은 공용 도메인은 안 돼요).
            광고 · 추적 출처는 넣지 않아요
          </p>
          <div className="row">
            <button type="submit" className="cta small fit" disabled={busy || text.trim() === ''}>
              저장
            </button>
            <button
              type="button"
              className="ghost small fit"
              disabled={busy}
              onClick={() => setEditing(false)}
            >
              취소
            </button>
          </div>
        </form>
      ) : (
        <button type="button" className="ghost small fit" onClick={open}>
          허용 출처 고치기
        </button>
      )}
    </div>
  );
}
