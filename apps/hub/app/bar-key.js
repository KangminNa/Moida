// 빠른 입력의 단축키 (docs/허브.md 5p-5장). core의 buddyPrefs{bar}와 껍데기의 keys{bar}. app.js의 h · send · state를 쓴다 (함께 읽힌다)

const BAR_MAC = /Mac/.test(navigator.platform);
const BAR_KEYS = [
  ['alt-space', BAR_MAC ? '⌥ Space' : 'Alt + Space'],
  ['ctrl-shift-space', BAR_MAC ? '⌃⇧ Space' : 'Ctrl + Shift + Space'],
  ['off', '끄기'],
];
const CHAT_KEY = BAR_MAC ? '⌥⌘ Space' : 'Ctrl + Alt + Space';

function barNote(key) {
  if (key === 'off') return `끄면 ${CHAT_KEY}로 O.D 옆의 대화창만 열려요`;
  if (state.barFailed) return `다른 앱이 쓰는 단축키예요. 지금은 ${CHAT_KEY}로 열려요`;
  return '어느 앱에서든 누르면 화면 가운데에 입력 칸이 떠요. 보내면 닫히고 답은 O.D가 보여 줘요';
}

// biome-ignore lint/correctness/noUnusedVariables: links.js가 부른다
function barKeyCard() {
  const key = state.buddyPrefs?.bar;
  if (!key) return null;
  return h(
    'div',
    { class: 'card grants' },
    h(
      'div',
      { class: 'gl' },
      h(
        'div',
        { class: 'w' },
        h('div', null, '바로 시키기'),
        h('div', { class: 'long' }, barNote(key)),
      ),
    ),
    h(
      'div',
      { class: 'seats three', role: 'radiogroup', 'aria-label': '바로 시키기 단축키' },
      BAR_KEYS.map(([value, name]) =>
        h(
          'button',
          {
            class: 'btn soft small',
            type: 'button',
            role: 'radio',
            'aria-checked': value === key ? 'true' : 'false',
            onclick: () => send({ type: 'buddyPrefs', bar: value }),
          },
          name,
        ),
      ),
    ),
    !BAR_MAC &&
      key === 'alt-space' &&
      !state.barFailed &&
      h('div', { class: 'pageset' }, 'Alt + Space로 열던 창 메뉴는 쓰는 동안 열리지 않아요'),
  );
}
