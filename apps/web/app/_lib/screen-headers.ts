// 웹이 그리는 화면의 보안 머리글 (next.config.ts가 붙인다).
//   frame-ancestors · X-Frame-Options: 다른 사이트가 우리 화면을 겹쳐 놓고 누르게 하지 못하게
//   form-action: 폼은 이 사이트로만 (화면의 폼은 모두 fetch로 보낸다)
//   Referrer-Policy: 다른 사이트로 갈 때 도메인만 넘기고 경로·파라미터는 넘기지 않게
//   Strict-Transport-Security: https로 한 번 온 브라우저는 늘 https로 (http에서는 브라우저가 무시)
// 스크립트 출처까지 막는 전체 CSP는 블로그 화면(M4)에서 플러그인의 외부 스크립트와 함께 정한다.
export const SCREEN_HEADERS: readonly { key: string; value: string }[] = [
  {
    key: 'Content-Security-Policy',
    value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
];

// 웹이 그리는 화면의 최상위 경로 (서버로 넘기는 경로 포함). 화면 머리글은 이 경로와 첫 화면(/)에 붙인다.
// next.config가 쓴다. 구조 검사가 app/ 폴더 · next.config의 rewrites와 맞춰 본다 (앱 화면은 2026-12-05 S9에 없앴다)
export const WEB_ROUTES: readonly string[] = [
  'admin',
  'api',
  'connect',
  'graph',
  'install',
  'login',
  'mcp',
  'oauth',
  'oidc',
  'search',
  'w',
];

/** 서버가 격리 머리글을 붙여 내는 웹의 최상위 경로 (결과물 공유 링크) */
export const SERVER_ISOLATED_ROUTES: readonly string[] = ['share'];
