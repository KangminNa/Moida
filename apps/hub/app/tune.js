// 입력 칸의 모델 · 생각 정도 (docs/허브.md 5d-9장). 앱 → core job{do: 'options', chatId?} · core → 앱 options{chatId, old, got}.
// 고른 것은 다음 말에 실려 가고(job send의 model · effort) 다음 답부터 쓰인다. 새 작업은 마지막에 고른 것으로 시작한다.
// app.js보다 먼저 읽힌다
const TUNE_KEY = 'moida.tune';
const EFFORTS = { low: '낮음', medium: '보통', high: '높음', xhigh: '매우 높음', max: '최대' };
const TUNE = {
  open: false,
  /** 서버가 아는가. 아직 모르면 null, 옛 서버면 false */
  can: null,
  /** 작업(새 작업은 빈 글) → 고를 수 있는 것 */
  got: new Map(),
  asked: new Set(),
  /** 작업 → 고르고 아직 보내지 않은 것 */
  picks: new Map(),
};

const tuneAt = () => state.on.chatId ?? '';

function tuneLast(engine) {
  try {
    const last = JSON.parse(localStorage.getItem(TUNE_KEY) ?? 'null');
    if (last?.engine === engine) return { model: String(last.model), effort: String(last.effort) };
  } catch {
    // 읽지 못하면 기본으로
  }
  return null;
}

/** 지금 고른 것. 고를 수 없게 된 값은 기본으로 */
function tuneNow(got) {
  const at = tuneAt();
  const pick = TUNE.picks.get(at) ?? (at ? got.chosen : (tuneLast(got.engine.name) ?? got.chosen));
  // 대화에서 이미 고른 것은 목록에 없어도 그대로 보인다
  if (pick === got.chosen) return pick;
  return {
    model: got.models.some((m) => m.value === pick.model) ? pick.model : '',
    effort: got.efforts.includes(pick.effort) ? pick.effort : '',
  };
}

/** 새로 연 작업의 것을 묻는다. 웹에서 바꿨을 수 있어 열 때마다 */
// biome-ignore lint/correctness/noUnusedVariables: tabs.js가 부른다
const tuneFresh = () => {
  TUNE.open = false;
  TUNE.asked.delete(tuneAt());
};
// biome-ignore lint/correctness/noUnusedVariables: app.js가 부른다
const tuneClear = () => {
  TUNE.can = null;
  for (const book of [TUNE.got, TUNE.asked, TUNE.picks]) book.clear();
};

function tuneAsk() {
  const at = tuneAt();
  if (TUNE.asked.has(at) || state.login?.state !== 'done') return;
  TUNE.asked.add(at);
  send({ type: 'job', do: 'options', ...(at ? { chatId: at } : {}) });
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 take가 부른다
function tuneTake({ chatId, old, got }) {
  const at = chatId ?? '';
  if (old) TUNE.can = false;
  else if (got) {
    TUNE.can = true;
    TUNE.got.set(at, got);
  } else setTimeout(() => TUNE.asked.delete(at), 10_000);
}

/** 말에 실어 보낼 것. 바꾸지 않았으면 싣지 않는다 */
// biome-ignore lint/correctness/noUnusedVariables: talk.js가 부른다
function tuneWish() {
  const at = tuneAt();
  const got = TUNE.got.get(at);
  if (!got || (!at && RIVAL.rows)) return {};
  const { model, effort } = tuneNow(got);
  if (model === got.chosen.model && effort === got.chosen.effort) return {};
  if (at) TUNE.got.set(at, { ...got, chosen: { model, effort } });
  TUNE.picks.delete(at);
  return { model, effort };
}

function tunePick(got, change, mark) {
  const pick = { ...tuneNow(got), ...change };
  TUNE.picks.set(tuneAt(), pick);
  try {
    localStorage.setItem(TUNE_KEY, JSON.stringify({ engine: got.engine.name, ...pick }));
  } catch {
    // 다음 새 작업이 기본으로 시작할 뿐이다
  }
  render();
  document.querySelector(`[data-tune="${mark}"]`)?.focus();
}

const tuneModel = (got, value) => got.models.find((m) => m.value === value)?.label ?? value;

function tuneToggle() {
  TUNE.open = !TUNE.open;
  if (TUNE.open) {
    TUNE.asked.delete(tuneAt());
    tuneAsk();
  }
  render();
  document.querySelector(TUNE.open ? '.tune [aria-checked="true"]' : '.tune-chip')?.focus();
}

/** 보내기 왼쪽의 칩: 지금 쓰는 모델과 생각 정도 */
// biome-ignore lint/correctness/noUnusedVariables: talk.js가 부른다
function tuneChip() {
  tuneAsk();
  const got = TUNE.got.get(tuneAt());
  // 후보를 여럿 두면 모델은 후보마다 고른다
  if (!got || !TUNE.can || (!tuneAt() && RIVAL.rows)) return null;
  const now = tuneNow(got);
  const model = tuneModel(got, now.model || got.base.model) || '기본 모델';
  const effort = EFFORTS[now.effort || got.base.effort];
  return h(
    'button',
    {
      class: 'tune-chip',
      type: 'button',
      title: '모델과 생각 정도 고르기',
      'aria-haspopup': 'dialog',
      'aria-expanded': TUNE.open ? 'true' : 'false',
      onclick: tuneToggle,
    },
    h('span', null, effort ? `${model} · 생각 ${effort}` : model),
    icon('down', 13, 2),
  );
}

// biome-ignore lint/correctness/noUnusedVariables: talk.js가 부른다
function tuneMenu() {
  const got = TUNE.open && TUNE.can ? TUNE.got.get(tuneAt()) : null;
  if (!got || (!tuneAt() && RIVAL.rows)) return null;
  const now = tuneNow(got);
  const base = got.base.model ? `지금은 ${tuneModel(got, got.base.model)}` : '';
  const row = (kind, value, kids) =>
    h(
      'button',
      {
        type: 'button',
        role: 'radio',
        'aria-checked': now[kind] === value ? 'true' : 'false',
        'data-tune': `${kind}-${value}`,
        onclick: () => tunePick(got, { [kind]: value }, `${kind}-${value}`),
      },
      kids,
    );
  return h(
    'div',
    { class: 'tune', role: 'dialog', 'aria-label': '모델과 생각 정도' },
    h('div', { class: 'tune-h' }, '모델', h('small', null, got.engine.label)),
    h(
      'div',
      { class: 'tune-m', role: 'radiogroup', 'aria-label': '모델' },
      [{ value: '', label: '기본' }, ...got.models].map((m) =>
        row('model', m.value, [
          h('span', null, m.label, m.value === '' && base && h('small', null, base)),
          now.model === m.value && icon('check', 15, 2.2),
        ]),
      ),
    ),
    got.efforts.length > 0 && [
      h('div', { class: 'tune-h line' }, '생각 정도'),
      h(
        'div',
        { class: 'tune-e', role: 'radiogroup', 'aria-label': '생각 정도' },
        ['', ...got.efforts].map((e) => row('effort', e, e === '' ? '기본' : (EFFORTS[e] ?? e))),
      ),
    ],
    h('p', null, state.on.chatId ? '다음 답부터 바뀌어요' : '이 작업에 쓰여요'),
  );
}

document.addEventListener('pointerdown', (e) => {
  if (!TUNE.open || e.target.closest?.('.tune, .tune-chip')) return;
  TUNE.open = false;
  // 누른 것이 그 자리에서 눌리게, 다시 그리는 것은 그 뒤에
  setTimeout(render);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && TUNE.open && !e.isComposing) tuneToggle();
});
