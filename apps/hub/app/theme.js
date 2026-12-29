// 이 화면만의 취향 (docs/허브.md 8d장): 어두운 화면 · 밝은 화면, 왼쪽 · 오른쪽 칸을 접었는지. 이 창에만 남긴다. 맨 먼저 읽힌다
const LOOK_KEY = 'moida-look';
/** 이 폭보다 좁으면 사람이 펴기 전에는 오른쪽 칸을 접어 둔다 */
const LOOK_WIDE = 1240;
const look = { theme: 'dark', left: true, right: null, ...lookSaved() };

function lookSaved() {
  try {
    const saved = JSON.parse(localStorage.getItem(LOOK_KEY) ?? '{}');
    return saved && typeof saved === 'object' ? saved : {};
  } catch {
    return {};
  }
}

function lookSet(change) {
  Object.assign(look, change);
  try {
    localStorage.setItem(LOOK_KEY, JSON.stringify(look));
  } catch {
    // 저장하지 못하면 이 창을 닫을 때까지만
  }
  lookPaint();
  render();
}

/** 창의 제목 줄도 같은 색으로 (앱 껍데기에서만) */
function lookPaint() {
  const theme = look.theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  const now = window.__TAURI__?.window?.getCurrentWindow?.();
  now?.setTheme?.(theme).catch(() => {});
}
lookPaint();

// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
const lookRight = () => look.right ?? window.innerWidth >= LOOK_WIDE;

// biome-ignore lint/correctness/noUnusedVariables: app.js의 설정이 부른다
function lookCard() {
  const light = look.theme === 'light';
  return h(
    'div',
    { class: 'card grants' },
    h(
      'div',
      { class: 'gl' },
      h(
        'div',
        { class: 'w' },
        h('div', null, '밝은 화면'),
        h('div', null, '끄면 어두운 화면이에요'),
      ),
      h('button', {
        class: 'tg',
        type: 'button',
        role: 'switch',
        'aria-checked': light ? 'true' : 'false',
        'aria-label': '밝은 화면',
        onclick: () => lookSet({ theme: light ? 'dark' : 'light' }),
      }),
    ),
  );
}
