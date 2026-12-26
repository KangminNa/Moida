// 모으지 않을 폴더 (O5a, docs/팀.md). core의 skip{folders, seen}. app.js보다 먼저 읽힌다
// 여기서 시작한 세션은 서버로 보내지 않는다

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
