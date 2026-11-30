'use client';

import { type FormEvent, useState } from 'react';
import { CopyButton } from '../../_ui/CopyButton';

/** 보내는 본문: clientSecret이 없으면 그대로 둔다, null이면 지운다 */
export type OAuthClientBody = { clientId: string | null; clientSecret?: string | null };

// 미리 등록한 OAuth 클라이언트 (2026-11-29, MCP 커넥터 · API 커넥터가 함께 쓴다).
// 동적 등록이 없는 로그인 서버면 그 서비스의 개발자 화면에서 클라이언트(웹 앱)를 만들고, 돌아올 주소를 거기 넣은 뒤
// client_id · client_secret을 여기 넣는다. 비밀값은 서버가 잠그고 다시 보이지 않는다. 저장은 패널이 돌린다
export function OAuthClientForm({
  clientId,
  secretSet,
  redirectUri,
  busy,
  problem,
  onSubmit,
  onEdit,
}: {
  clientId: string | null;
  secretSet: boolean;
  /** 그 서비스에 등록할 돌아올 주소 (사이트 주소가 없으면 null) */
  redirectUri: string | null;
  busy: boolean;
  problem: string | null;
  onSubmit: (body: OAuthClientBody) => Promise<boolean>;
  onEdit: () => void;
}) {
  const [id, setId] = useState(clientId ?? '');
  const [secret, setSecret] = useState('');

  function submit(event: FormEvent) {
    event.preventDefault();
    const body: OAuthClientBody = { clientId: id.trim() || null };
    if (secret.trim()) body.clientSecret = secret.trim();
    void onSubmit(body).then((ok) => ok && setSecret(''));
  }

  function clear() {
    if (!window.confirm('넣은 클라이언트를 지울까요? 이 클라이언트로 한 로그인도 끝나요')) return;
    void onSubmit({ clientId: null });
  }

  return (
    <form className="stack" onSubmit={submit}>
      <small>
        자동 등록이 없는 로그인 서버면 그 서비스의 개발자 화면에서 OAuth 클라이언트(웹 앱)를 만들고
        아래 돌아올 주소를 넣어요
      </small>
      {redirectUri ? (
        <div className="row">
          <code className="mono clamp">{redirectUri}</code>
          <CopyButton text={redirectUri} label="주소 복사" />
        </div>
      ) : (
        <p className="error">사이트 주소부터 정해 주세요 (설정의 블로그 정보)</p>
      )}
      <label className="field">
        <span>client_id</span>
        <input
          className="input"
          autoComplete="off"
          maxLength={500}
          value={id}
          onChange={(e) => {
            onEdit();
            setId(e.target.value);
          }}
        />
      </label>
      <label className="field">
        <span>client_secret (공개 클라이언트면 비움)</span>
        <input
          className="input"
          type="password"
          autoComplete="off"
          maxLength={2000}
          placeholder={secretSet ? '넣어 둠 · 바꿀 때만 새 값' : '서비스에서 받은 값'}
          value={secret}
          onChange={(e) => {
            onEdit();
            setSecret(e.target.value);
          }}
        />
      </label>
      <small>비밀값은 서버가 잠그고 다시 보이지 않아요. AI도 보지 못해요</small>
      {problem && <p className="error">{problem}</p>}
      <div className="row">
        <button type="submit" className="cta small" disabled={busy || !id.trim()}>
          클라이언트 저장
        </button>
        {clientId && (
          <button type="button" className="ghost" disabled={busy} onClick={clear}>
            지우기
          </button>
        )}
      </div>
    </form>
  );
}
