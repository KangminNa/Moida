// 코드 작업의 화면 확인 (docs/허브.md 5d-3장): 고치기 전과 고친 뒤의 사진. app.js보다 먼저 읽힌다.
// 앱 → core job{do: 'shots', chatId, path, again}, core → 앱 jobShots{chatId, paths, path, url, busy, error, shots}
const SHOTS = 'shots';
const SHOT_SIZES = [
  [1280, '컴퓨터'],
  [390, '휴대폰'],
];
/** 보고 있다고 core에 알린 작업 */
let shotsAsked = null;
/** 큰 사진을 화면을 그릴 때마다 다시 만들지 않게 */
let shotsMade = null;

/** 보는 사진의 주인: 후보를 맡긴 작업이면 그 후보의 일 */
const shotsOf = () => rivalAt()?.task_id ?? state.on.chatId;

function shotsAsk(path = null, again = false) {
  shotsAsked = shotsOf();
  send({ type: 'job', do: 'shots', chatId: shotsAsked, path, again });
}

/** AI 없이 본 문제들 */
function shotBad(s) {
  return [
    s.wide > 1 && `옆으로 ${s.wide}px 넘침`,
    s.status >= 400 && `응답 ${s.status}`,
    s.errors.length > 0 && `콘솔 오류 ${s.errors.length}개`,
  ].filter(Boolean);
}

function shotOne(s, side) {
  const bad = s ? [s.note, ...shotBad(s)].filter(Boolean) : [];
  return h(
    'figure',
    { class: 'shot-1' },
    h(
      'figcaption',
      null,
      h('b', null, side),
      s && h('span', { class: bad.length ? 'bad' : '' }, bad.join(' · ') || '문제 없음'),
    ),
    s
      ? h('img', { src: `data:image/jpeg;base64,${s.image}`, alt: `${side} ${s.path} ${s.width}` })
      : h('div', { class: 'empty shot-no' }, '찍지 않았어요'),
    s?.errors.length ? h('code', null, s.errors.join('\n')) : null,
  );
}

function shotsBody(v) {
  const of = (width, side) => v.shots.find((s) => s.width === width && s.side === side);
  const blocked = Math.max(0, ...v.shots.map((s) => s.blocked));
  return h(
    'div',
    null,
    SHOT_SIZES.map(([width, name]) =>
      h(
        'section',
        { class: 'shot-s' },
        h('div', { class: 'shot-n' }, `${name} · ${width}`),
        h(
          'div',
          { class: 'shot-2' },
          shotOne(of(width, 'before'), '고치기 전'),
          shotOne(of(width, 'after'), '고친 뒤'),
        ),
      ),
    ),
    blocked > 0 &&
      h('p', { class: 'shot-w' }, `인터넷에서 받는 글꼴 · 그림 ${blocked}개는 빠져 보일 수 있어요`),
  );
}

/** 마지막으로 찍은 때 */
function shotWhen(v) {
  const ago = jobAgo(v.shots.at(-1)?.at);
  return /\d(분|시간)$/.test(ago) ? `${ago} 전에 찍음` : `${ago} 찍음`;
}

function shotsHead(v) {
  return h(
    'div',
    { class: 'pane-h' },
    rivalSelect(),
    v.paths.length > 1
      ? h(
          'select',
          {
            class: 'shot-p',
            'aria-label': '페이지',
            onchange: (e) => shotsAsk(e.target.value),
          },
          v.paths.map((p) => h('option', { value: p, selected: p === v.path }, p)),
        )
      : h('span', { title: v.path }, v.path),
    h('span', { class: 'shot-t' }, v.busy ? '찍는 중…' : shotWhen(v)),
    h(
      'button',
      {
        class: 'btn soft small',
        type: 'button',
        disabled: v.busy || !v.url,
        title: v.url ? null : '개발 서버가 꺼져 있어요',
        onclick: () => shotsAsk(v.path, true),
      },
      '다시 찍기',
    ),
    h(
      'button',
      {
        class: 'btn soft small',
        type: 'button',
        disabled: !v.url,
        title: v.url ? null : '개발 서버가 꺼져 있어요',
        onclick: () => openUrl(v.url),
      },
      '브라우저로 열기',
    ),
  );
}

// biome-ignore lint/correctness/noUnusedVariables: pane.js가 부른다
function shotsView() {
  const id = shotsOf();
  if (shotsAsked !== id) shotsAsk();
  const v = state.shots?.chatId === id ? state.shots : null;
  if (!v?.shots.length)
    return [
      rivalOpen() && h('div', { class: 'pane-h' }, rivalSelect()),
      h(
        'div',
        { class: 'pane-b' },
        h(
          'div',
          { class: 'empty pad' },
          v ? '화면이 바뀌는 작업이면 고치기 전과 고친 뒤의 사진이 여기에 보여요' : '불러오는 중…',
        ),
      ),
    ];
  if (shotsMade?.of !== v.shots) shotsMade = { of: v.shots, el: shotsBody(v) };
  return [
    shotsHead(v),
    v.error && h('div', { class: 'note bad pad' }, v.error),
    h('div', { class: 'pane-b', 'data-keep': `shots-${v.chatId}-${v.path}` }, shotsMade.el),
  ];
}
