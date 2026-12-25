// Claude Code 비밀값 가리기 (docs/비밀가리기.md). core의 mask{on, error}. app.js보다 먼저 읽힌다

// biome-ignore lint/correctness/noUnusedVariables: app.js의 세션 탭이 부른다
function maskView() {
  const s = state.mask;
  if (!s) return null;
  const note = s.on
    ? '새 대화부터 적용돼요. 실패한 명령의 출력은 가리지 못해요'
    : 'AI가 읽기 전에 비밀번호 · 토큰 · 키를 [비밀 3f2a]로 바꿔요';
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
        h('div', null, 'Claude Code 비밀값 가리기'),
        h('div', { class: 'long', role: s.error ? 'alert' : null }, s.error ?? note),
      ),
      h('button', {
        class: 'tg',
        type: 'button',
        role: 'switch',
        'aria-checked': s.on ? 'true' : 'false',
        'aria-label': s.on ? '비밀값 가리기 끄기' : '비밀값 가리기 켜기',
        onclick: () => send({ type: 'mask', on: !s.on }),
      }),
    ),
  );
}
