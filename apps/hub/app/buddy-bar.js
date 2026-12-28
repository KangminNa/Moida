// 빠른 입력 (5p-5, docs/허브.md): 단축키로 화면 가운데에 뜨는 입력 바. 대화창(buddy-chat.js)의 입력 칸 · 단추를 함께 쓰고
// 여기서는 최근에 시킨 말의 목록과, 보낸 뒤 답이 오면 O.D 옆에 대화창을 여는 일만 한다. buddy-chat.js보다 먼저 읽힌다
const RECENT_MAX = 4;
const bar = {
  open: false,
  /** 최근에 시킨 말 (core의 asks) */
  asks: [],
  /** 목록에서 고른 줄. 없으면 -1 */
  pick: -1,
  /** 빠른 입력으로 보내고 답을 기다린다 */
  waiting: false,
};

/** 쓴 글이 든 것만. 이미 그대로 썼으면 뺀다 */
function barItems(typed) {
  const text = typed.trim().toLowerCase();
  return bar.asks
    .filter((t) => t.toLowerCase() !== text && t.toLowerCase().includes(text))
    .slice(0, RECENT_MAX);
}

// biome-ignore lint/correctness/noUnusedVariables: buddy-chat.js가 부른다
function drawBar(field, list) {
  const items = bar.open ? barItems(field.value) : [];
  bar.pick = Math.min(bar.pick, items.length - 1);
  list.hidden = items.length === 0;
  list.replaceChildren(
    ...items.map((text, i) => {
      const row = document.createElement('div');
      row.id = `recent-${i}`;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', i === bar.pick ? 'true' : 'false');
      row.textContent = text;
      row.dataset.text = text;
      return row;
    }),
  );
  if (bar.pick >= 0) field.setAttribute('aria-activedescendant', `recent-${bar.pick}`);
  else field.removeAttribute('aria-activedescendant');
}

/** 고른 말을 입력 칸에 넣는다. 바로 보내지 않아 고쳐 쓸 수 있다 */
function barFill(field, text) {
  bar.pick = -1;
  field.value = text;
  field.setSelectionRange(text.length, text.length);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/** 위아래로 고르고 Enter로 넣는다. 여기서 쓴 키면 true */
// biome-ignore lint/correctness/noUnusedVariables: buddy-chat.js가 부른다
function barKey(e, field) {
  if (!bar.open) return false;
  const items = barItems(field.value);
  if (e.key === 'Enter' && bar.pick >= 0 && items[bar.pick]) {
    barFill(field, items[bar.pick]);
    return true;
  }
  // 여러 줄을 쓰는 중에는 화살표가 커서를 옮긴다
  if (field.value.includes('\n') || items.length === 0) return false;
  if (e.key === 'ArrowDown') bar.pick = Math.min(bar.pick + 1, items.length - 1);
  else if (e.key === 'ArrowUp' && bar.pick >= 0) bar.pick -= 1;
  else return false;
  return true;
}

/** 보낸 말의 답 · 물음 · 실패가 왔나. 한 번만 true */
// biome-ignore lint/correctness/noUnusedVariables: buddy-chat.js가 부른다
function barAnswered(talk) {
  if (!bar.waiting) return false;
  if (!talk.error && ['sending', 'working'].includes(talk.state)) return false;
  bar.waiting = false;
  return true;
}
