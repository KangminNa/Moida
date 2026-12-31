// 폴더가 있는 작업의 "화면과 코드" 탭에서 개발 서버를 볼 때 (docs/허브.md 5d-10장, 컴퓨터의 화면은 trail.js): 위는 개발 서버의 화면, 아래는 오류가 난 줄. 오른쪽 칸에는 찾은 문제. app.js보다 먼저 읽힌다.
// 앱 → core job{do: 'live', act: look · open · back · mouse · wheel · key · text · ime · dialog · again · drop · drawn},
// core → 앱 jobLive{chatId, copy, ready, open, url, size, busy, error, dialog, problems}, 화면 한 장마다 liveShot{n, jpeg, width, height, at}
const LIVE = 'live';
/** 오류가 난 줄의 위아래로 보이는 줄 수 */
const LIVE_AROUND = 8;
const LIVE_BUSY = { open: '여는 중…', moda: 'Moda가 누르는 중', again: '다시 눌러 보는 중' };
/** core에 알린 것: 어느 작업을 보고 있나 */
let liveAsked = null;
/** 고른 문제 */
let livePicked = null;
/** 주소 칸과 화면은 다시 그려도 같은 것을 쓴다 */
let liveUrl = null;
let liveBox = null;
let liveShown = null;

const liveSend = (act, more = {}) => send({ type: 'job', do: LIVE, act, ...more });
/** 지금 보는 작업의 것만 */
function liveNow() {
  const v = state.live;
  return v && v.chatId === state.on.chatId && v.copy === rivalCopy() ? v : null;
}
/** 저절로 고를 탭인가 */
// biome-ignore lint/correctness/noUnusedVariables: pane.js가 부른다
const liveFirst = () => {
  const v = liveNow();
  return v !== null && (v.open || v.problems.length > 0);
};

/** 무엇을 보고 있는지 바뀌면 core에 알린다: 보는 동안만 화면이 온다 */
// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
function liveLook() {
  const { chatId, kind } = state.on;
  if (kind !== 'code' || !chatId || !jobItem()?.place) {
    if (liveAsked?.show) liveSend('look', { ...liveAsked, show: false });
    liveAsked = null;
    return;
  }
  const show = Boolean(liveBox?.isConnected) && document.visibilityState === 'visible';
  const next = { chatId, ...(rivalCopy() ? { copy: rivalCopy() } : {}), show };
  if (JSON.stringify(next) === JSON.stringify(liveAsked)) return;
  if (liveAsked?.chatId !== chatId || liveAsked?.copy !== next.copy) {
    livePicked = null;
    liveShown = null;
    liveBox?.classList.remove('has');
  }
  liveAsked = next;
  liveSend('look', next);
}
/** core가 새로 떴다 */
// biome-ignore lint/correctness/noUnusedVariables: app.js가 부른다
function liveLost() {
  liveAsked = null;
  state.live = null;
}

/** 화면 한 장. 다시 그리지 않고 사진만 바꾼다 */
// biome-ignore lint/correctness/noUnusedVariables: app.js의 take가 부른다
function liveFrame(msg) {
  const box = liveScreen();
  const img = box.querySelector('img');
  liveShown = { width: msg.width, height: msg.height };
  box.style.setProperty('--w', `${msg.width}px`);
  box.style.setProperty('--r', msg.width / msg.height);
  img.src = `data:image/jpeg;base64,${msg.jpeg}`;
  box.classList.add('has');
  const at = box.querySelector('.live-at');
  at.hidden = !msg.at;
  if (msg.at) {
    at.style.left = `${(msg.at.x / msg.width) * 100}%`;
    at.style.top = `${(msg.at.y / msg.height) * 100}%`;
  }
  const done = () => liveSend('drawn', { n: msg.n });
  img.decode().then(done, done);
}

function liveSpot(e) {
  const r = liveBox.querySelector('img').getBoundingClientRect();
  if (!liveShown || r.width === 0) return null;
  return {
    x: Math.round(((e.clientX - r.left) * liveShown.width) / r.width),
    y: Math.round(((e.clientY - r.top) * liveShown.height) / r.height),
  };
}

/** 움직임과 굴리기는 화면을 그리는 만큼만 보낸다 */
let liveMove = null;
let liveRoll = null;
let liveTick = 0;
function liveSoon() {
  liveTick ||= requestAnimationFrame(() => {
    liveTick = 0;
    if (liveMove) liveSend('mouse', liveMove);
    if (liveRoll) liveSend('wheel', liveRoll);
    liveMove = null;
    liveRoll = null;
  });
}

/** 글은 보이지 않는 칸으로 받는다: 한글처럼 모아 쓰는 글자도 그대로 넘기게 */
function liveKeys() {
  let making = false;
  const flush = (el) => {
    if (el.value) liveSend('text', { text: el.value });
    el.value = '';
  };
  return h('textarea', {
    class: 'live-k',
    'aria-label': '개발 화면에 쓰기',
    spellcheck: 'false',
    autocomplete: 'off',
    oncompositionstart: () => {
      making = true;
    },
    oncompositionupdate: (e) => liveSend('ime', { text: e.data ?? '' }),
    oncompositionend: (e) => {
      making = false;
      // 지우고 끝냈으면 쓰던 글자를 거둔다
      if (!e.data) liveSend('ime', { text: '' });
      flush(e.target);
    },
    oninput: (e) => !making && flush(e.target),
    onkeydown: (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      const short = e.metaKey || e.ctrlKey;
      // 붙여넣기와 앱의 단축키는 그대로 둔다
      if (short ? !/^[az]$/i.test(e.key) : e.key.length > 1 ? /^F\d/.test(e.key) : e.key !== ' ')
        return;
      if (/^(Shift|Control|Alt|Meta|CapsLock|Process|Unidentified|HangulMode)$/.test(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      const mods =
        (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
      liveSend('key', { key: e.key, code: e.code || e.key, vk: e.keyCode, mods });
    },
  });
}

function liveScreen() {
  if (liveBox) return liveBox;
  const keys = liveKeys();
  const mouse = (kind, e) => {
    const at = liveSpot(e);
    if (at)
      liveSend('mouse', { kind, ...at, count: Math.min(3, e.detail || 1), held: e.buttons === 1 });
  };
  const img = h('img', {
    alt: '개발 서버의 화면',
    draggable: 'false',
    onmousedown: (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const r = img.getBoundingClientRect();
      // 모아 쓰는 글자의 고르기 창이 누른 자리 옆에 뜨게
      keys.style.left = `${e.clientX - r.left}px`;
      keys.style.top = `${e.clientY - r.top}px`;
      keys.focus({ preventScroll: true });
      mouse('down', e);
      window.addEventListener('mouseup', (up) => mouse('up', up), { once: true });
    },
    onmousemove: (e) => {
      const at = liveSpot(e);
      if (!at) return;
      liveMove = { kind: 'move', ...at, count: 1, held: e.buttons === 1 };
      liveSoon();
    },
  });
  img.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      const at = liveSpot(e);
      if (!at) return;
      const step = e.deltaMode === 1 ? 16 : 1;
      const [dx, dy] = [
        (liveRoll?.dx ?? 0) + e.deltaX * step,
        (liveRoll?.dy ?? 0) + e.deltaY * step,
      ];
      liveRoll = { ...at, dx, dy };
      liveSoon();
    },
    { passive: false },
  );
  const at = h('span', { class: 'live-at' });
  at.hidden = true;
  liveBox = h('div', { class: 'live-s' }, img, at, keys);
  return liveBox;
}

function liveBar(v) {
  liveUrl ??= h('input', {
    class: 'live-u',
    'aria-label': '주소',
    spellcheck: 'false',
    maxlength: 1000,
    onkeydown: (e) => {
      if (e.key !== 'Enter' || e.isComposing) return;
      const path = liveUrl.value.trim().replace(/^(https?:\/\/)?[^/\s]*:\d+(?=\/|$)/, '') || '/';
      liveSend('open', { path: path.startsWith('/') ? path : `/${path}` });
      liveUrl.blur();
    },
    onblur: () => render(),
  });
  if (document.activeElement !== liveUrl)
    liveUrl.value = (v?.url ?? '').replace(/^https?:\/\//, '').replace(/\/$/, '');
  const off = !v?.ready || v.busy !== null;
  liveUrl.disabled = !v?.ready;
  const size = (key, name) =>
    h(
      'button',
      {
        type: 'button',
        disabled: off,
        'aria-pressed': v?.size === key ? 'true' : 'false',
        onclick: () => v.size !== key && liveSend('open', { size: key }),
      },
      name,
    );
  return h(
    'div',
    { class: 'pane-h live-h' },
    bothPick(),
    rivalSelect(),
    iconButton('back', '뒤로', () => liveSend('back'), { disabled: off || !v.open }),
    iconButton('sync', '새로 고침', () => liveSend('open'), { disabled: off }),
    liveUrl,
    h(
      'div',
      { class: 'live-z', role: 'group', 'aria-label': '화면 크기' },
      size('desk', '컴퓨터'),
      size('phone', '휴대폰'),
    ),
    iconButton('out', '내 브라우저로 열기', () => openUrl(v.url), {
      disabled: !v?.ready || !v.url,
    }),
  );
}

/** 이 작업의 Moda에게 바로 말한다 */
function liveTell(text, said = text) {
  if (state.job?.state === 'sending') return;
  send({ type: 'job', do: 'send', text, said, ...placeWish() });
  state.follow = true;
  render();
}

function liveEmpty(v) {
  if (!v) return h('div', { class: 'empty pad' }, '불러오는 중…');
  if (v.ready) return h('div', { class: 'empty pad' }, v.error ?? '화면을 여는 중…');
  return h(
    'div',
    { class: 'live-e' },
    h('p', null, '개발 서버가 켜지면 여기에서 화면을 보고 눌러 볼 수 있어요'),
    h(
      'button',
      {
        class: 'btn soft small',
        type: 'button',
        disabled: talkBusy(),
        onclick: () => liveTell('개발 서버를 켜고 화면을 열어 줘'),
      },
      'Moda에게 켜 달라고 하기',
    ),
  );
}

function liveDialog({ type, message }) {
  const answer = (ok, name, look) =>
    h(
      'button',
      { class: `btn small ${look}`, type: 'button', onclick: () => liveSend('dialog', { ok }) },
      name,
    );
  return h(
    'div',
    { class: 'live-d', role: 'dialog', 'aria-label': '페이지의 확인 창' },
    h('p', null, message || '페이지가 묻고 있어요'),
    h(
      'div',
      null,
      type !== 'alert' && answer(false, '취소', 'soft'),
      answer(true, '확인', 'accent'),
    ),
  );
}

const livePick = (v) =>
  v?.problems.find((p) => p.id === livePicked) ??
  v?.problems.find((p) => p.state !== 'fixed') ??
  v?.problems.at(-1) ??
  null;

/** 오류가 난 줄과 그 둘레. 고친 뒤에는 바뀐 줄 */
function liveCode(p) {
  const place = p.places[0];
  if (!place)
    return h('div', { class: 'empty pad' }, '어느 줄에서 났는지 찾지 못했어요. ', h('br'), p.text);
  const { file, line } = place;
  if (p.state === 'fixed') return codeDiffBody(file, codeSee('lines', file));
  const { value, why } = codeSee('read', file);
  const said = why ?? (value?.why && (CODE_WHY[value.why] ?? '읽지 못했어요'));
  if (said) return h('div', { class: 'empty pad' }, said);
  if (value?.text == null) return h('div', { class: 'empty pad' }, '불러오는 중…');
  const marks = codeMarks(file);
  const from = Math.max(0, (line ?? 1) - 1 - LIVE_AROUND);
  const rows = value.text.split('\n').slice(from, from + LIVE_AROUND * 2 + 1);
  return h(
    'div',
    { class: 'code', role: 'region', 'aria-label': `${file}의 오류가 난 줄` },
    h(
      'div',
      { class: 'code-in' },
      rows.map((t, i) => {
        const at = from + i + 1;
        const row = codeRow(
          at === line ? 'same live-bad' : 'same',
          at,
          codeLine(noteCut(t), marks),
        );
        return at === line ? [row, h('p', { class: 'live-w' }, p.why ?? p.title)] : row;
      }),
    ),
  );
}

function liveBelow(v, p) {
  const place = p.places[0];
  // 오른쪽 칸의 카드로 고를 수 있으면 여기서는 고르지 않는다
  const cards = lookRight() && (state.on.side ?? 'branch') === 'branch' && !paneNarrow();
  return h(
    'section',
    { class: 'live-c', 'aria-label': '코드' },
    h(
      'div',
      { class: 'pane-h' },
      v.problems.length > 1 && !cards
        ? h(
            'select',
            {
              class: 'shot-p',
              'aria-label': '볼 문제',
              onchange: (e) => {
                livePicked = Number(e.target.value);
                render();
              },
            },
            v.problems.map((o) => h('option', { value: String(o.id), selected: o === p }, o.title)),
          )
        : null,
      h('b', { title: place?.file }, place?.file ?? p.title),
      h('span', null, p.state === 'fixed' ? '바뀐 줄' : place ? '오류가 난 줄' : ''),
      place && iconButton('doc', '파일 열기', () => paneFile(place.file)),
    ),
    h('div', { class: 'pane-b', 'data-keep': `live-${v.chatId}-${p.id}` }, liveCode(p)),
  );
}

// biome-ignore lint/correctness/noUnusedVariables: pane.js가 부른다
function liveView() {
  const v = liveNow();
  const p = livePick(v);
  const error = v?.open && v.error;
  const below = p ? liveBelow(v, p) : bothCode();
  return [
    liveBar(v),
    error && h('div', { class: 'note bad pad', role: 'alert' }, error),
    h(
      'div',
      { class: below ? 'live-g two' : 'live-g' },
      h(
        'div',
        { class: v?.open ? `live-p ${v.size}` : 'live-p off' },
        liveScreen(),
        !v?.open && liveEmpty(v),
        v?.open && v.busy && h('span', { class: 'live-b', role: 'status' }, LIVE_BUSY[v.busy]),
        v?.dialog && liveDialog(v.dialog),
      ),
      below,
    ),
  ];
}

function liveWhen(p) {
  if (p.when === null) return '페이지를 열면 나요';
  return p.when.endsWith(' 키') ? `${p.when} 누르면 나요` : `"${p.when}" 누르면 나요`;
}

/** 카드의 셋째 줄: [모양, 글] */
function liveState(p) {
  if (p.state === 'fixed') return ['ok', '다시 눌러 보니 나지 않아요'];
  if (p.state === 'unsure') return ['', `다시 눌러 보지 못했어요 · ${p.stuck}`];
  if (p.why && talkBusy()) return ['fix', `고치는 중 · ${liveWhen(p)}`];
  if (p.state === 'again') return ['bad', '다시 눌러 보니 또 나요'];
  return ['', liveWhen(p)];
}

function liveCard(p, v) {
  const on = livePick(v) === p && paneAt(state.on) === LIVE;
  const [look, line] = liveState(p);
  const place = p.places[0];
  const at = place ? (place.line ? `${place.file}:${place.line}` : place.file) : null;
  const small = (name, more) =>
    h('button', { class: 'btn soft small', type: 'button', ...more }, name);
  const photo = (src, name) =>
    src &&
    h(
      'figure',
      null,
      h('figcaption', null, name),
      h('img', { src: `data:image/jpeg;base64,${src}`, alt: `${name} 화면` }),
    );
  return h(
    'div',
    { class: `live-i ${look}${on ? ' on' : ''}` },
    h(
      'button',
      {
        class: 'live-t',
        type: 'button',
        title: p.text,
        'aria-current': on ? 'true' : null,
        onclick: () => {
          livePicked = p.id;
          paneShow(LIVE);
        },
      },
      h('b', null, p.title),
      at && h('code', null, at),
      h('em', null, line),
    ),
    on &&
      p.state === 'fixed' &&
      (p.before || p.after) &&
      h('div', { class: 'live-ba' }, photo(p.before, '고치기 전'), photo(p.after, '고친 뒤')),
    on &&
      h(
        'div',
        { class: 'live-do' },
        p.state !== 'fixed' &&
          small('맡기기', {
            title: 'Moda에게 고쳐 달라고 해요',
            disabled: talkBusy() || rivalOpen(),
            onclick: () =>
              liveTell(
                `브라우저에서 찾은 문제 ${p.id}번을 고치고 다시 눌러 확인해 줘${at ? `\n${at}` : ''}`,
                '브라우저에서 찾은 문제를 고치고 다시 눌러 확인해 줘',
              ),
          }),
        small('다시 눌러 보기', {
          disabled: !v.ready || v.busy !== null,
          onclick: () => liveSend('again', { id: p.id }),
        }),
        iconButton('x', '목록에서 빼기', () => liveSend('drop', { id: p.id })),
      ),
  );
}

/** 오른쪽 칸: 찾은 문제 · 고친 문제 */
// biome-ignore lint/correctness/noUnusedVariables: side.js가 부른다
function liveSide() {
  const v = liveNow();
  if (!v?.problems.length) return null;
  const done = v.problems.filter((p) => p.state === 'fixed');
  const left = v.problems.filter((p) => p.state !== 'fixed');
  const list = (name, items) =>
    items.length > 0 && [sideHead(name, items.length), items.map((p) => liveCard(p, v))];
  return h('section', { class: 'live-l' }, list('찾은 문제', left), list('고친 문제', done));
}
