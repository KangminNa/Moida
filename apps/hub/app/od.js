// 앱 화면의 O.D 설정 (V2): 보이기 · 생각 보이기. app.js의 h · send · state를 쓴다 (함께 읽힌다)
// biome-ignore lint/correctness/noUnusedVariables: app.js의 지금 탭이 부른다
function buddyCard() {
  const p = state.buddyPrefs;
  if (!p) return null;
  const row = (key, title, note, off) =>
    h(
      'div',
      { class: 'gl' },
      h('div', { class: 'w' }, h('div', null, title), h('div', null, note)),
      h('button', {
        class: 'tg',
        type: 'button',
        role: 'switch',
        'aria-checked': p[key] ? 'true' : 'false',
        'aria-label': title,
        disabled: off,
        onclick: () => send({ type: 'buddyPrefs', [key]: !p[key] }),
      }),
    );
  return h(
    'div',
    { class: 'card grants' },
    row('show', 'O.D 보이기', '일하는 동안 화면 위에서 지금 하는 일을 알려 줘요', false),
    row('thoughts', '생각 보이기', '말풍선에 Moda의 생각을 한 줄로 보여 줘요', !p.show),
  );
}
