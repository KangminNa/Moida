// 처음 준비 (2026-12-26, docs/허브.md): 로그인 단추 하나로 설치(없으면) → 로그인 → 확인. Claude와 Codex 한 줄씩이고
// 하나만 로그인하면 된다. app.js보다 먼저 읽힌다. Codex는 claude.codex{on, error, cli, …, signin{url, code}, check}
// core의 claude{on, error, cli, version, installError, installLine, signin{url, window}, check}. 토큰은 화면으로 돌아오지 않는다

// 입력 칸은 하나씩 계속 쓴다: 화면을 다시 그려도 붙여 넣던 글이 남는다
let tokenInput = null;
let codeInput = null;

function setupButton(label, onclick, main = false) {
  return h(
    'button',
    { class: main ? 'btn accent small' : 'btn soft small', type: 'button', onclick },
    label,
  );
}

function setupRow(mark, name, note, action, bad = false) {
  return h(
    'div',
    { class: 'gl' },
    h('div', { class: 'ico' }, icon(mark, 16)),
    h(
      'div',
      { class: 'w' },
      h('div', null, name),
      h('div', { class: 'long', role: bad ? 'alert' : null }, note),
    ),
    action,
  );
}

/** 붙여 넣는 칸 하나와 단추 */
function setupPaste(input, label, save) {
  return h('div', { class: 'own-row' }, input, setupButton(label, save, true));
}

function setupInput(label, placeholder, save) {
  return h('input', {
    class: 'field',
    type: 'password',
    autocomplete: 'off',
    spellcheck: 'false',
    placeholder,
    'aria-label': label,
    onkeydown: (e) => {
      if (e.key === 'Enter') save();
    },
  });
}

/** 로그인해서 바로 쓸 수 있는가 */
const claudeOn = (c) => c.on && c.cli === 'ready';
const codexOn = (c) => Boolean(c.codex?.on && c.codex.cli === 'ready');
/** 이 컴퓨터에서 쓸 AI가 하나라도 있는가 */
const aiOn = (c) => claudeOn(c) || codexOn(c);

const codexStep = (what) => () => send({ type: 'setup', do: what, tool: 'codex' });

function codexRow(c) {
  const x = c.codex;
  const row = (note, action, bad = false) => setupRow('lock', 'Codex 로그인', note, action, bad);
  const login = setupButton('로그인', codexStep('login'), !aiOn(c));
  if (x.cli === 'installing')
    return row(
      'Codex를 설치하고 있어요. 몇 분 걸릴 수 있어요',
      setupButton('취소', codexStep('cancel')),
    );
  if (x.signin)
    return row(
      x.signin.code
        ? '열린 화면에 아래 코드를 넣어 주세요'
        : x.signin.url
          ? '브라우저에서 승인해 주세요'
          : '로그인을 준비하고 있어요',
      setupButton('취소', codexStep('cancel')),
    );
  if (x.check === 'running')
    return row('짧은 질문을 보내고 답을 기다려요', setupButton('취소', codexStep('cancel')));
  if (x.on && x.cli === 'ready')
    return x.check === 'failed'
      ? row('로그인했지만 답을 받지 못했어요', login, true)
      : row(
          x.check === 'ok' ? '답을 받았어요. 준비됐어요' : '이 컴퓨터의 Moda가 써요',
          setupButton('로그아웃', codexStep('forget')),
        );
  const why = x.installError ?? x.error;
  return row(
    why ?? (claudeOn(c) ? '함께 로그인하면 Moda에 정한 AI로 일해요' : '내 ChatGPT 구독으로 일해요'),
    login,
    why !== null,
  );
}

/** 로그인하는 동안의 자리: 주소 열기 · 코드. 설치하지 못했으면 직접 하는 명령 */
function codexHelp(x) {
  if (x.signin?.url)
    return h(
      'div',
      { class: 'own-in' },
      x.signin.code && h('code', { class: 'one-code' }, x.signin.code),
      h(
        'div',
        null,
        !x.signin.code && '브라우저가 열리지 않았으면 ',
        setupButton('로그인 주소 열기', () => openUrl(x.signin.url)),
      ),
    );
  return x.installError ? installHelp(x.installLine) : null;
}

function installHelp(line) {
  return h(
    'div',
    { class: 'own-in' },
    '계속 안 되면 터미널에서 직접 설치하고 앱을 다시 켜 주세요',
    h('code', null, line),
  );
}

function loginRow(c) {
  if (claudeOn(c))
    return setupRow(
      'lock',
      'Claude 로그인',
      '이 컴퓨터의 Moda가 써요',
      setupButton('로그아웃', () => send({ type: 'claudeLogin', token: null })),
    );
  if (c.cli === 'installing')
    return setupRow(
      'lock',
      'Claude 로그인',
      'Claude Code를 설치하고 있어요. 몇 분 걸릴 수 있어요',
      setupButton('취소', () => send({ type: 'setup', do: 'cancel' })),
    );
  const cancel = () => {
    state.claudeOpen = false;
    send({ type: 'setup', do: 'cancel' });
    render();
  };
  if (c.signin)
    return setupRow(
      'lock',
      'Claude 로그인',
      c.signin.window ? '터미널 창에서 이어서 해 주세요' : '브라우저에서 승인해 주세요',
      setupButton('취소', cancel),
    );
  return setupRow(
    'lock',
    'Claude 로그인',
    c.installError ??
      c.error ??
      (codexOn(c) ? '함께 로그인하면 Moda에 정한 AI로 일해요' : '내 Claude 구독으로 일해요'),
    setupButton('로그인', () => send({ type: 'setup', do: 'login' }), !aiOn(c)),
    (c.installError ?? c.error) !== null,
  );
}

function checkRow(c) {
  const check = () => send({ type: 'setup', do: 'check' });
  if (c.check === 'running')
    return setupRow('check', '확인', '짧은 질문을 보내고 답을 기다려요', null);
  if (c.check === 'ok') return setupRow('check', '확인', '답을 받았어요. 준비됐어요', null);
  return setupRow(
    'check',
    '확인',
    '답을 받지 못했어요. 로그인과 인터넷 연결을 확인해 주세요',
    setupButton('다시', check),
    true,
  );
}

/** 로그인하는 동안의 자리: 주소 다시 열기 · 코드나 토큰 붙여 넣기 */
function signinHelp(c) {
  const token = () => {
    const value = tokenInput.value.trim();
    if (!value) return;
    tokenInput.value = '';
    state.claudeOpen = false;
    send({ type: 'claudeLogin', token: value });
  };
  const code = () => {
    const value = codeInput.value.trim();
    if (!value) return;
    codeInput.value = '';
    send({ type: 'setup', do: 'code', code: value });
  };
  if (c.signin && !c.signin.window) {
    codeInput ??= setupInput('브라우저에 나온 코드', '코드', code);
    return h(
      'div',
      { class: 'own-in' },
      c.signin.url &&
        h(
          'div',
          null,
          '브라우저가 열리지 않았으면 ',
          setupButton('로그인 주소 열기', () => openUrl(c.signin.url)),
        ),
      h('div', null, '브라우저에 코드가 나오면 여기에 붙여 넣어요'),
      setupPaste(codeInput, '보내기', code),
    );
  }
  if (!c.signin && !state.claudeOpen)
    return c.error
      ? h(
          'div',
          { class: 'own-in' },
          setupButton('토큰 직접 넣기', () => {
            state.claudeOpen = true;
            render();
          }),
        )
      : null;
  tokenInput ??= setupInput('Claude 토큰', 'sk-ant-oat…', token);
  return h(
    'div',
    { class: 'own-in' },
    h(
      'div',
      null,
      c.signin ? '로그인이 끝나면 터미널 창에 나온 토큰을 붙여 넣어요' : '터미널에서 ',
      !c.signin && h('code', null, 'claude setup-token'),
      !c.signin && '을 돌리고 나온 토큰을 붙여 넣어요',
    ),
    setupPaste(tokenInput, '저장', token),
    h('div', null, '이 컴퓨터에만 저장하고 서버로 보내지 않아요'),
  );
}

/** 로그인 줄과 그 아래의 도움 · 확인 */
function loginRows(c) {
  return [
    loginRow(c),
    c.installError && installHelp(c.installLine),
    !c.on && signinHelp(c),
    c.on && c.check && checkRow(c),
    c.codex && codexRow(c),
    c.codex && codexHelp(c.codex),
  ];
}

/** macOS: 꺼진 권한이 있으면 권한 탭으로 */
function permRow() {
  const p = state.osPerm;
  if (!p || (p.accessibility && p.events && p.screen)) return null;
  return setupRow(
    'desktop',
    '화면 제어 권한',
    '화면을 보고 누르는 일에 필요해요',
    setupButton('켜기', () => {
      state.tab = '권한';
      render();
    }),
  );
}

/** 로그인 전이거나 방금 확인했다: 대화 탭의 맨 위에 보인다 */
// biome-ignore lint/correctness/noUnusedVariables: talk.js가 부른다
function setupPending() {
  const c = state.claude;
  if (!c || c.cli === 'checking' || c.codex?.cli === 'checking') return false;
  // 확인이 끝났다는 줄은 말을 시작하면 걷는다 (연결 탭에 남는다)
  const talked = Boolean(state.talk?.lines?.length);
  const checked = (x) => x.check && !(x.check === 'ok' && talked);
  const going = (x) => Boolean(x && (x.signin || checked(x) || x.cli === 'installing'));
  return !aiOn(c) || going(c) || going(c.codex);
}

// biome-ignore lint/correctness/noUnusedVariables: talk.js가 부른다
function setupView() {
  const c = state.claude;
  if (!c || c.cli === 'checking') return [];
  const first = !aiOn(c);
  return [
    first && h('div', { class: 'lab' }, '처음 준비'),
    h('div', { class: 'card grants setup' }, loginRows(c), permRow()),
  ];
}

/** 다시 그려도 커서를 지킬 칸인가 */
// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
function setupTyping(el) {
  return el !== null && (el === tokenInput || el === codeInput);
}
