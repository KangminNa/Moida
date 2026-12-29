// 앱 화면의 오른쪽 칸 (docs/허브.md 5d-2장): 코드면 일하는 폴더, 데스크톱이면 지금 화면과 써도 되는 앱. app.js보다 먼저 읽힌다

const sideFact = (name, value) =>
  value && h('div', { class: 'fact' }, h('span', null, name), h('b', { title: value }, value));

function sideCode() {
  const chatId = state.job?.chatId;
  const p = jobItem()?.place;
  const folders = placeFolders();
  return [
    h('div', { class: 'hd2' }, h('b', null, chatId ? '작업 폴더' : '맡길 수 있는 폴더')),
    h(
      'div',
      { class: 'side', 'data-keep': 'side-code' },
      chatId &&
        (p
          ? [
              sideFact('저장소', folderName(p.dir)),
              sideFact('브랜치', p.branch),
              sideFact(p.copy ? '사본' : '폴더', p.copy ?? p.dir),
              h(
                'div',
                { class: 'note' },
                p.copy ? '원본 폴더는 그대로예요' : '이 폴더의 파일을 바로 고쳐요',
              ),
            ]
          : h('div', { class: 'empty' }, '폴더 없이 하는 일이에요')),
      !chatId && [
        folders.map((f) =>
          h(
            'div',
            { class: 'fact' },
            h('b', { title: f }, folderName(f)),
            h('span', null, placeRuns(f) ? '파일 · 명령 실행' : '파일만'),
          ),
        ),
        folders.length === 0 && h('div', { class: 'empty' }, '폴더를 고르면 여기에 보여요'),
      ],
      procRows(),
    ),
    p &&
      h(
        'div',
        { class: 'ft' },
        h(
          'button',
          {
            class: 'btn soft',
            type: 'button',
            onclick: () => send({ type: 'job', do: 'folder', chatId }),
          },
          '폴더 열기',
        ),
        h(
          'button',
          { class: 'btn soft', type: 'button', onclick: () => openWeb(chatId) },
          '웹에서 커밋 · PR',
        ),
      ),
  ];
}

const SIDE_SEAT = {
  right: '왼쪽 창은 계속 쓰셔도 돼요',
  left: '오른쪽 창은 계속 쓰셔도 돼요',
  second: '첫째 모니터는 계속 쓰셔도 돼요',
};

function sideDesktop() {
  const { run } = state;
  const apps = state.grants.filter((g) => g.hand === 'desktop' && !g.localOff);
  return [
    h('div', { class: 'hd2' }, h('b', null, '지금 화면')),
    h(
      'div',
      { class: 'side', 'data-keep': 'side-desktop' },
      run
        ? [
            runCard(run),
            SIDE_SEAT[state.seat?.side] && h('div', { class: 'note' }, SIDE_SEAT[state.seat.side]),
          ]
        : h('div', { class: 'empty' }, '지금 화면을 쓰는 일이 없어요'),
      h('div', { class: 'lab' }, '써도 되는 앱'),
      apps.map((g) =>
        h(
          'div',
          { class: 'fact' },
          h('b', null, g.target || '모든 앱'),
          h('span', null, g.mode === 'write' ? '보기 · 누르기' : '보기만'),
        ),
      ),
      apps.length === 0 &&
        h(
          'div',
          { class: 'fact' },
          h('span', null, '아직 없어요'),
          setupButton('허용', () => send({ type: 'setup', do: 'desktop' }), true),
        ),
      actRows(),
    ),
    run &&
      h(
        'div',
        { class: 'ft' },
        h(
          'button',
          {
            class: 'btn dark',
            type: 'button',
            onclick: () => send({ type: 'stop', scriptId: run.scriptId }),
          },
          icon('stop', 16, 2),
          '이 컴퓨터에서 손 떼기',
        ),
      ),
  ];
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
const sideView = () =>
  h('aside', { class: 'r' }, state.kind === 'code' ? sideCode() : sideDesktop());
