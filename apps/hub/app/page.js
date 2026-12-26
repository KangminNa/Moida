// Chrome 직접 연결 (docs/허브.md 8n장). core의 page{on, state}. app.js보다 먼저 읽힌다

const CHROME_SETTING = 'chrome://inspect/#remote-debugging';
const PAGE_NOTE = {
  off: '개발자용이에요. 켜면 Chrome 페이지를 사진 대신 글로 읽어 더 빨라요',
  setup: '아래 설정을 켠 뒤 연결을 눌러 주세요',
  idle: '연결을 누르면 Chrome이 허용할지 물어요',
  asking: 'Chrome 창에서 허용을 눌러 주세요',
  on: '연결됐어요. 30분 쓰지 않으면 끊어요',
  refused: '허용하지 않아서 화면을 보며 해요',
};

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
        h('div', { class: 'long', role: 'status' }, PAGE_NOTE[s.state] ?? ''),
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
    s.state === 'setup' && pageSetup(),
  );
}

/** 처음 한 번: Chrome의 설정. Chrome이 바깥에서 여는 것을 막아 사람이 주소를 넣는다 */
function pageSetup() {
  return h(
    'div',
    { class: 'pageset' },
    h('div', null, 'Chrome 주소창에 이 주소를 넣고 Allow remote debugging을 켜 주세요'),
    h('input', {
      class: 'field',
      readonly: true,
      value: CHROME_SETTING,
      'aria-label': 'Chrome 설정 주소',
      onfocus: (e) => e.target.select(),
    }),
    h('div', null, '켜 두면 이 컴퓨터의 다른 프로그램도 Chrome에 연결을 물을 수 있어요'),
  );
}
