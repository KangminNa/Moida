import { type CustomDecorator, SetMetadata } from '@nestjs/common';

// 다른 사이트에서 넘어오는 로그인 흐름의 입구 (GET 정리 G1, 2026-12-06).
// 다른 사이트의 링크로 연 GET(Sec-Fetch-Site: cross-site)은 쿠키를 보지 않고 방문자로 다룬다 (account의 ActorGuard):
// SameSite=Lax 쿠키가 맨 위 이동에는 실려, 링크 하나로 로그인한 사람의 이름으로 무언가가 일어나지 않게.
// 이 표시를 단 핸들러만 예외다: OAuth · OIDC 승인과 돌아오는 곳처럼 바깥 사이트가 보내 주는 것이 정상인 주소.
// 이런 주소는 state · PKCE · 한 번 쓰는 코드로 요청이 이 흐름의 것인지 따로 확인한다
export const CROSS_SITE_ENTRY = 'moida:cross-site-entry';

export const CrossSiteEntry = (): CustomDecorator => SetMetadata(CROSS_SITE_ENTRY, true);
