import { useState } from 'react';
import type { Call } from './browser-types';

// 쿠키 · 캐시 지우기 (2026-11-29, 콘솔 › 브라우저 화면): 서버 브라우저의 로그인된 프로필에서
//   이 사이트만: 지금 탭의 사이트로 가는 쿠키와 그 사이트의 저장소 (로그인이 풀린다)
//   전부: 모든 쿠키와 캐시 (모든 사이트에서 로그아웃된다)
// 기다리는 클릭이 쓸 로그인이면 서버가 거절한다 (409). 되돌릴 수 없어 누르기 전에 묻는다.

export function ScreenClear({ call, tab, url }: { call: Call; tab: string; url: string }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  const host = hostOf(url);

  async function clear(scope: 'site' | 'all') {
    const question =
      scope === 'site'
        ? `${host}의 쿠키 · 저장소를 지울까요? 이 사이트의 로그인이 풀려요`
        : '서버 브라우저의 모든 쿠키 · 캐시를 지울까요? 모든 사이트에서 로그아웃돼요';
    if (!window.confirm(question)) return;
    setBusy(true);
    const reply = await call('POST', 'screen/clear', scope === 'site' ? { scope, tab } : { scope });
    setBusy(false);
    if (!reply.ok) return setResult(reply.message);
    const cleared = (reply.data as { cleared?: number }).cleared ?? 0;
    setResult(
      scope === 'site'
        ? `${host}의 쿠키 ${cleared}개와 저장소를 지웠어요`
        : `쿠키 ${cleared}개와 캐시를 지웠어요`,
    );
  }

  return (
    <div className="row">
      <button
        type="button"
        className="ghost small"
        disabled={busy || host === null}
        title={host === null ? '이 탭에는 지울 사이트가 없어요' : undefined}
        onClick={() => clear('site')}
      >
        이 사이트 쿠키 지우기
      </button>
      <button type="button" className="ghost small" disabled={busy} onClick={() => clear('all')}>
        쿠키 · 캐시 전부 지우기
      </button>
      {result && (
        <p className="note" role="status">
          {result}
        </p>
      )}
    </div>
  );
}

/** http(s) 주소의 호스트. 빈 탭 · 설정 화면이면 null */
function hostOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    return /^https?:$/.test(parsed.protocol) ? parsed.host : null;
  } catch {
    return null;
  }
}
