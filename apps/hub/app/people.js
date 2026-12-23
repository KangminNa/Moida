// 앱 화면의 팀 사람 (O5b, docs/팀.md 7장): 온 요청 · 준 허락 · 지금 누가 쓰는가. app.js의 h · icon · send · state를 쓴다 (함께 읽힌다).
// 허락하기 · 넓히기는 웹에서만 한다. 여기서는 끄기만
const TERMS = { hour: '1시간', today: '오늘까지', open: '거둘 때까지' };

const what = (g) => `${HANDS[g.hand] ?? g.hand} · ${g.target || '전체'}`;
const modeChip = (mode) =>
  h('span', { class: mode === 'write' ? 'chip' : 'chip r' }, mode === 'write' ? '쓰기' : '읽기');

/** "15:30까지" · "12월 25일까지" · "거둘 때까지" */
function untilText(until) {
  if (!until) return TERMS.open;
  const at = new Date(until);
  if (at.toDateString() === new Date().toDateString()) return `${clock(until)}까지`;
  if (at.getHours() === 0 && at.getMinutes() === 0 && at - Date.now() < 86400000)
    return TERMS.today;
  return `${at.getMonth() + 1}월 ${at.getDate()}일까지`;
}

/** 답을 기다리는 요청: 답은 웹에서 */
// biome-ignore lint/correctness/noUnusedVariables: app.js의 지금 · 권한 탭이 부른다
function askCards() {
  return state.asks.map((a) =>
    h(
      'div',
      { class: 'card ask' },
      h('div', { class: 'h2' }, `${a.name ?? '다른 사람'} 님이 이 컴퓨터를 쓰려고 해요`),
      h('div', { class: 'note' }, a.reason),
      h(
        'div',
        { class: 'gl' },
        h('div', { class: 'ico' }, icon(a.hand, 16)),
        h('div', { class: 'w' }, h('div', null, what(a)), h('div', null, TERMS[a.term] ?? '')),
        modeChip(a.mode),
      ),
      h(
        'button',
        { class: 'btn accent', type: 'button', onclick: openWeb, disabled: !state.status?.web },
        icon('out', 15),
        '웹에서 답하기',
      ),
    ),
  );
}

/** 팀 사람에게 준 허락 */
// biome-ignore lint/correctness/noUnusedVariables: app.js의 권한 탭이 부른다
function shareRows() {
  if (state.shares.length === 0) return null;
  return [
    h('div', { class: 'lab' }, '다른 사람에게 준 허락'),
    h(
      'div',
      { class: 'card grants' },
      state.shares.map((s) =>
        h(
          'div',
          { class: 'gl' },
          h('div', { class: 'ico' }, icon(s.hand, 16)),
          h(
            'div',
            { class: 'w' },
            h('div', null, `${s.name ?? '다른 사람'} 님`),
            h('div', { title: s.target }, `${what(s)} · ${untilText(s.until)}`),
          ),
          modeChip(s.mode),
          h('button', {
            class: 'tg',
            type: 'button',
            role: 'switch',
            'aria-checked': 'true',
            'aria-label': `${s.name ?? '다른 사람'} 님의 ${what(s)} 허락 끄기`,
            title: '끄면 하던 일도 멈춰요. 다시 켜기는 웹에서',
            onclick: () => send({ type: 'grantOff', grantId: s.id }),
          }),
        ),
      ),
    ),
  ];
}
