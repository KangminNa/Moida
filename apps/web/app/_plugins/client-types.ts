// 플러그인이 앱 라이브러리(moida.js)에 붙이는 브라우저 스크립트 하나 (목록 파일 client.file, 2026-11-28).
// 글자는 `function (moida, settings, api) { … }`의 몸통이다: moida.js가 켜졌고 앱이 선언한(modules) 플러그인의 것만 공개 설정 ·
// 자기 API를 부르는 api(method, 경로, 본문)와 함께 부른다 (플러그인 API 0.17)
export type PluginClientSource = { plugin: string; source: string };
