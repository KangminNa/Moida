// Chrome 직접 연결 (docs/허브.md 8n장). core의 page{on, state}. app.js보다 먼저 읽힌다

const CHROME_SETTING = 'chrome://inspect/#remote-debugging';
const PAGE_NOTE = {
  off: '켜면 Chrome 페이지를 사진 대신 글로 읽어 더 빨라요. Chrome 설정과 허용은 앱이 대신 눌러요',
  setup: 'Chrome을 켜고 연결을 눌러 주세요',
  idle: 'Chrome 일을 맡기면 알아서 연결해요',
  linking: 'Chrome에서 대신 누르는 중이에요. 잠깐 손을 떼 주세요',
  asking: 'Chrome 창에서 허용을 눌러 주세요',
  on: '연결됐어요. 30분 쓰지 않으면 끊고 다음 일에 다시 연결해요',
  refused: '연결하지 못해서 화면을 보며 해요',
};
const PAGE_RISK =
  '켜 두면 이 컴퓨터의 다른 프로그램도 Chrome에 연결을 물을 수 있어요. 연결되면 로그인된 탭을 모두 볼 수 있어요. Moda는 자주 읽는 사이트의 읽기 방법을 배워 이 컴퓨터에 저장해요';
const API_NOTE =
  'Moda가 배운 읽기 방법이에요. 사이트가 공식으로 준 방법은 아니에요. 부르면 읽음으로 바뀌거나 조회 수가 오를 수 있어요';

const FLOW_NOTE =
  '새것이 오면 Moda를 깨우는 사이트예요. 확인은 AI 없이 이 앱이 해요. 확인하는 동안에는 자동 로그아웃이 늦어질 수 있어요';
/** 쉬거나 멈춘 까닭 (site-flow.ts의 Rest · End) */
const FLOW_REST = {
  login: '로그인이 풀려서 쉬고 있어요. 그 탭에서 로그인해 주세요',
  tab: '탭이 닫혀서 쉬고 있어요. 열면 이어서 확인해요',
  chrome: 'Chrome에 연결되지 않아 쉬고 있어요',
  slow: '사이트가 답하지 않아 다시 해 보고 있어요',
  no_grant: '이 컴퓨터를 다룰 권한이 없어 쉬고 있어요',
  paused: '이 컴퓨터가 멈춰 있어 쉬고 있어요',
  changed: '사이트가 바뀌어 멈췄어요. Moda에게 다시 배우라고 해 주세요',
  api_gone: '배운 읽기 방법이 없어져 멈췄어요. Moda에게 다시 배우라고 해 주세요',
};

/** 꺼진 채 Chrome 일을 한 대화의 켜기 카드 (docs/허브.md 8n-4장). 이 컴퓨터에서 한 번만 보인다 */
// biome-ignore lint/correctness/noUnusedVariables: talk.js가 부른다
function pageOffer(chatId) {
  const s = state.page;
  if (!s?.offer || s.offer !== chatId) return null;
  return h(
    'div',
    { class: 'card grants labcards' },
    h(
      'div',
      { class: 'gl' },
      h('div', { class: 'ico' }, icon('desktop', 16)),
      h(
        'div',
        { class: 'w' },
        h('div', null, s.on ? 'Chrome 직접 연결을 켰어요' : 'Chrome 일을 화면 사진으로 했어요'),
        h(
          'div',
          { class: 'long', role: 'status' },
          s.on
            ? (PAGE_NOTE[s.state] ?? '')
            : 'Chrome 직접 연결을 켜면 페이지를 글로 읽어 더 빠르고, 파일 올리기 · 긴 목록 · 달력도 할 수 있어요',
        ),
      ),
      !s.on &&
        h(
          'button',
          {
            class: 'btn small',
            type: 'button',
            'aria-label': 'Chrome 직접 연결 켜기',
            onclick: () => send({ type: 'page', on: true }),
          },
          '켜기',
        ),
    ),
    !s.on && h('div', { class: 'pageset' }, PAGE_RISK),
  );
}

// biome-ignore lint/correctness/noUnusedVariables: app.js가 부른다
function pageView() {
  const s = state.page;
  if (!s) return null;
  return h(
    'div',
    { class: 'card grants' },
    h(
      'div',
      { class: 'gl' },
      h('div', { class: 'ico' }, icon('desktop', 16)),
      h(
        'div',
        { class: 'w' },
        h('div', null, 'Chrome 직접 연결'),
        h(
          'div',
          { class: 'long', role: 'status' },
          s.left ? 'Chrome 설정은 아직 켜져 있어요' : (PAGE_NOTE[s.state] ?? ''),
        ),
      ),
      ['setup', 'idle', 'refused'].includes(s.state) &&
        h(
          'button',
          {
            class: 'btn soft small',
            type: 'button',
            onclick: () => send({ type: 'page', on: null }),
          },
          s.state === 'refused' ? '다시 연결' : '연결',
        ),
      h('button', {
        class: 'tg',
        type: 'button',
        role: 'switch',
        'aria-checked': s.on ? 'true' : 'false',
        'aria-label': s.on ? 'Chrome 직접 연결 끄기' : 'Chrome 직접 연결 켜기',
        onclick: () => send({ type: 'page', on: !s.on }),
      }),
    ),
    s.state === 'off' && !s.left && h('div', { class: 'pageset' }, PAGE_RISK),
    (s.state === 'setup' || s.left) && pageSetup(s.on),
    s.apis?.length > 0 && h('div', { class: 'pageset' }, API_NOTE),
    ...(s.apis ?? []).map(apiRow),
    s.flows?.length > 0 && h('div', { class: 'pageset' }, FLOW_NOTE),
    ...(s.flows ?? []).map(flowRow),
  );
}

/** 배운 읽기 API 하나 (docs/허브.md 8o장). 지우면 Moda가 화면으로 읽는다 */
function apiRow(a) {
  return h(
    'div',
    { class: 'gl' },
    h('div', { class: 'ico' }, icon('chat', 16)),
    h(
      'div',
      { class: 'w' },
      h('div', null, a.name),
      h('div', { class: 'long' }, `${a.site} · ${a.what}`),
    ),
    h(
      'button',
      {
        class: 'btn soft small',
        type: 'button',
        'aria-label': `${a.name} 지우기`,
        onclick: () => send({ type: 'siteApiOff', id: a.id }),
      },
      '지우기',
    ),
  );
}

/** 새것을 확인하는 사이트 하나 (docs/허브.md 8p장) */
function flowRow(f) {
  const on = f.state !== 'off';
  return h(
    'div',
    { class: 'gl' },
    h('div', { class: 'ico' }, icon('sync', 16)),
    h(
      'div',
      { class: 'w' },
      h('div', null, f.name),
      h(
        'div',
        { class: 'long' },
        on ? (FLOW_REST[f.reason] ?? `${f.site} · ${f.minutes}분마다`) : `${f.site} · 꺼 둠`,
      ),
    ),
    h(
      'button',
      {
        class: 'btn soft small',
        type: 'button',
        'aria-label': `${f.name} 새것 확인 지우기`,
        onclick: () => send({ type: 'siteFlow', id: f.id, on: null }),
      },
      '지우기',
    ),
    h('button', {
      class: 'tg',
      type: 'button',
      role: 'switch',
      'aria-checked': on ? 'true' : 'false',
      'aria-label': `${f.name} 새것 확인 ${on ? '끄기' : '켜기'}`,
      onclick: () => send({ type: 'siteFlow', id: f.id, on: !on }),
    }),
  );
}

/** 앱이 Chrome의 설정을 바꾸지 못했을 때 그 사람이 하는 길 */
function pageSetup(on) {
  return h(
    'div',
    { class: 'pageset' },
    h(
      'div',
      null,
      on
        ? 'Chrome이 켜져 있는데도 안 되면 주소창에 아래 주소를 넣고 Allow remote debugging을 켜 주세요'
        : '주소창에 아래 주소를 넣고 Allow remote debugging을 꺼 주세요',
    ),
    h('input', {
      class: 'field',
      readonly: true,
      value: CHROME_SETTING,
      'aria-label': 'Chrome 설정 주소',
      onfocus: (e) => e.target.select(),
    }),
    h('div', null, PAGE_RISK),
  );
}
