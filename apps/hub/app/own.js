// 이 컴퓨터 사람이 정하는 것 둘 (O5a, docs/팀.md). core의 claude{on, error} · skip{folders, seen}. app.js보다 먼저 읽힌다
//   내 Claude 로그인: `claude setup-token`이 준 토큰을 이 컴퓨터에만 둔다. 화면에는 있는지만 돌아온다
//   모으지 않을 폴더: 여기서 시작한 세션은 서버로 보내지 않는다

// 입력 칸은 하나를 계속 쓴다: 화면을 다시 그려도 붙여 넣던 글이 남는다
let claudeInput = null;

// biome-ignore lint/correctness/noUnusedVariables: app.js의 지금 탭이 부른다
function claudeView() {
  const c = state.claude;
  if (!c) return null;
  const open = state.claudeOpen === true;
  const toggle = () => {
    state.claudeOpen = !open;
    render();
  };
  const save = () => {
    const token = claudeInput.value.trim();
    if (!token) return;
    claudeInput.value = '';
    state.claudeOpen = false;
    send({ type: 'claudeLogin', token });
  };
  if (open)
    claudeInput ??= h('input', {
      class: 'field',
      type: 'password',
      autocomplete: 'off',
      spellcheck: 'false',
      placeholder: 'sk-ant-oat…',
      'aria-label': 'Claude 토큰',
      onkeydown: (e) => {
        if (e.key === 'Enter') save();
      },
    });
  return h(
    'div',
    { class: 'card grants' },
    h(
      'div',
      { class: 'gl' },
      h('div', { class: 'ico' }, icon('lock', 16)),
      h(
        'div',
        { class: 'w' },
        h('div', null, '내 Claude 로그인'),
        h(
          'div',
          null,
          c.error ?? (c.on ? '이 컴퓨터의 Moda가 써요' : '팀원은 있어야 Moda가 일해요'),
        ),
      ),
      c.on
        ? h(
            'button',
            {
              class: 'btn soft small',
              type: 'button',
              onclick: () => send({ type: 'claudeLogin', token: null }),
            },
            '지우기',
          )
        : h(
            'button',
            {
              class: 'btn soft small',
              type: 'button',
              'aria-expanded': open ? 'true' : 'false',
              onclick: toggle,
            },
            open ? '취소' : '넣기',
          ),
    ),
    !c.on &&
      open &&
      h(
        'div',
        { class: 'own-in' },
        h(
          'div',
          null,
          '터미널에서 ',
          h('code', null, 'claude setup-token'),
          '을 돌리고 나온 토큰을 붙여 넣어요',
        ),
        h(
          'div',
          { class: 'own-row' },
          claudeInput,
          h('button', { class: 'btn accent', type: 'button', onclick: save }, '저장'),
        ),
        h('div', null, '이 컴퓨터에만 저장하고 서버로 보내지 않아요'),
      ),
  );
}

/** 긴 경로는 끝 두 폴더만 굵게, 전체는 아래 줄에 */
function folderRow(path, note, button) {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return h(
    'div',
    { class: 'gl' },
    h(
      'div',
      { class: 'w' },
      h('div', null, parts.slice(-1)[0] ?? path),
      h('div', { class: 'own-path', title: path }, note ? `${path} · ${note}` : path),
    ),
    button,
  );
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 세션 탭이 부른다
function skipView() {
  const s = state.skip;
  if (!s) return null;
  const folders = Array.isArray(s.folders) ? s.folders : [];
  const open = state.skipOpen === true;
  const seen = open && Array.isArray(s.seen) ? s.seen.filter((f) => !folders.includes(f.path)) : [];
  const set = (path, on) => send({ type: 'skipFolder', path, on });
  return [
    h('div', { class: 'lab' }, '모으지 않을 폴더'),
    h(
      'div',
      { class: 'card grants' },
      h(
        'div',
        { class: 'gl' },
        h('div', { class: 'ico' }, icon('files', 16)),
        h(
          'div',
          { class: 'w' },
          h('div', null, folders.length ? `${folders.length}개 폴더` : '없음'),
          h('div', null, '여기서 한 세션은 서버로 보내지 않아요'),
        ),
        h(
          'button',
          {
            class: 'btn soft small',
            type: 'button',
            'aria-expanded': open ? 'true' : 'false',
            onclick: () => {
              state.skipOpen = !open;
              if (!open) send({ type: 'skipLook' });
              render();
            },
          },
          open ? '닫기' : '고르기',
        ),
      ),
      folders.map((path) =>
        folderRow(
          path,
          null,
          h(
            'button',
            { class: 'btn soft small', type: 'button', onclick: () => set(path, false) },
            '다시 모으기',
          ),
        ),
      ),
      open &&
        h(
          'div',
          { class: 'own-in' },
          h('div', null, '하위 폴더도 함께 빠져요. 이미 보낸 세션은 서버에 남아요'),
        ),
      open &&
        h(
          'div',
          { class: 'own-list' },
          s.seen === null
            ? h('div', { class: 'empty' }, '찾는 중')
            : seen.length
              ? seen.map((f) =>
                  folderRow(
                    f.path,
                    `세션 ${f.sessions}개`,
                    h(
                      'button',
                      { class: 'btn soft small', type: 'button', onclick: () => set(f.path, true) },
                      '빼기',
                    ),
                  ),
                )
              : h('div', { class: 'empty' }, '고를 폴더가 없어요'),
        ),
    ),
  ];
}
