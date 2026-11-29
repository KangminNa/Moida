// moida.mail (메일 플러그인의 앱 모듈, 플러그인 API 0.17, docs/스토어.md 15장): moida.json의 modules에 "mail"을 적은 앱에 붙는다.
//   moida.mail.subscribe(메일 주소) → 확인 메일을 보낸다. 받은 사람이 메일의 링크를 눌러야 구독된다 (두 번 확인).
//   앱은 부른 앱의 소식만 구독한다 (앱 도메인 · 공통 앱 도메인이 앱을 정한다). 격리된 화면(미리 보기 · 기본 도메인)에서는 Error.
// 이 글은 function (moida, settings, api) { … }의 몸통이다: api(method, 경로, 본문)는 /api/p/email/<경로>를 부른다.
// 소식을 보내는 것은 관리자가 콘솔에서 한다 (원칙 7: 여러 사람에게 보내는 것은 승인 뒤).
moida.mail = {
  subscribe(address) {
    // 확인 메일의 링크가 수신 동의다: 화면은 "확인 메일을 보냈어요"를 보이고 메일에서 끝낸다
    return api('POST', 'subscribe', { address: String(address || '').trim(), agree: true });
  },
};
