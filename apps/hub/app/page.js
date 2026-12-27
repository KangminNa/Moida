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
  '켜 두면 이 컴퓨터의 다른 프로그램도 Chrome에 연결을 물을 수 있어요. 연결되면 로그인된 탭을 모두 볼 수 있어요. Moda는 자주 읽는 사이트의 읽기 방법을 배워 여기에 저장해요';
const API_NOTE =
  'Moda가 배운 읽기 방법이에요. 사이트가 공식으로 준 방법은 아니에요. 부르면 읽음으로 바뀌거나 조회 수가 오를 수 있어요';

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
