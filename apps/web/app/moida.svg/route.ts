// 기본 탭 아이콘: 사이트 로고를 올리지 않았을 때 브라우저 탭에 보이는 Moda 얼굴 "O.D" (_ui/ModaFace와 같은 모양, 2026-12-07).
// 탭 아이콘은 화면의 CSS 토큰을 읽을 수 없어 globals.css의 --accent-ink · --accent · --accent-soft 값을 그대로 쓴다.
// 정적 파일(public/)이 아니라 경로로 낸다 (sw.js와 같은 까닭: 운영 이미지는 .next만 옮긴다).
export const dynamic = 'force-static';

const FACE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<rect width="64" height="64" rx="18" fill="#eef0fc"/>
<circle cx="18" cy="32" r="9" fill="none" stroke="#3a45b8" stroke-width="4"/>
<path d="M38 23h4a9 9 0 0 1 0 18h-4z" fill="none" stroke="#3a45b8" stroke-width="4" stroke-linejoin="round"/>
<circle cx="30" cy="38" r="2.8" fill="#4f5bd5"/>
</svg>
`;

export function GET() {
  return new Response(FACE, {
    headers: {
      'content-type': 'image/svg+xml; charset=utf-8',
      'cache-control': 'public, max-age=86400',
    },
  });
}
