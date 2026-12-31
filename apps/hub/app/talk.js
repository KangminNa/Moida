// 가운데 칸: 연 작업의 대화 (docs/허브.md 5d-2 · 8d장). core의 job{chatId, state, lines, error, message, live{doing, text}, spent}를 그리고
// 입력은 job{do: 'send', text, said?(메모를 붙였으면 사람이 쓴 글만), redirect?, kind, folder, copy, rivals?, photos?, model?, effort?} · 멈춤은 workStop{chatId}로 보낸다. 승인과 아주 긴 결과는 웹에서 본다.
// O.D · 빠른 입력의 대화(talk)는 따로다 (buddy-chat.js).
// 글은 h()의 글 자식(textContent)으로만 넣는다 (Moda · 서버에서 온 글이 섞인다). app.js보다 먼저 읽힌다
/** 이보다 긴 답은 앞부분만 보이고 나머지는 웹에서 */
const ANSWER_MAX = 6000;
const TALK_ERROR = {
  no_login: '서버에 로그인하면 시킬 수 있어요',
  offline: '서버에 닿지 않아요. 잠시 뒤 다시 이어요',
  notes_long: '메모와 글을 합쳐 8000자까지 보낼 수 있어요. 나눠서 보내 주세요',
  too_long: '8000자까지 쓸 수 있어요. 긴 글은 웹에서 파일로 붙여 주세요',
  refused: '서버가 받지 않았어요',
};
const EXAMPLES = {
  code: [
    '이 폴더가 어떤 프로젝트인지 설명해줘',
    '테스트 돌려보고 깨진 것 고쳐줘',
    'README를 지금 코드에 맞게 고쳐줘',
  ],
  desktop: ['다운로드 폴더 정리해줘', '크롬에서 메일 열어줘', '다운로드에서 제일 큰 파일 뭐야?'],
};
// 입력 칸은 하나를 계속 쓴다: 소식이 올 때마다 화면을 다시 그려도 쓰던 글 · 커서가 남는다 (render가 포커스를 되돌린다)
let talkInput = null;
/** 일하는 중에 보낸 말의 상태 (core의 TalkSays) */
const SAY = {
  now: '지금 단계가 끝나면 읽어요',
  start: '시작하면 함께 읽어요',
  read: '읽었어요',
  apart: '따로 답해요',
  swap: '하던 데서 이어서 바꿔요',
};
/** 붙이지 못한 까닭 (다시 쓰면 지운다) */
let talkUnpasted = '';
/** 지금 넘치는가 (바뀔 때만 다시 그린다) */
let talkOver = false;
/** 작업마다 쓰다 만 글과 붙인 사진 */
const talkDrafts = new Map();
const talkPhotoDrafts = new Map();
/** 지금 붙여 둔 사진들 (photos.js) */
let talkPhotos = [];

const talkKey = (chatId, kind) => chatId ?? kind;
/** 다른 작업으로 넘어가기 전에 쓰던 글을 적어 둔다 */
// biome-ignore lint/correctness/noUnusedVariables: tabs.js가 부른다
function talkKeep() {
  if (talkInput) talkDrafts.set(talkKey(state.on.chatId, state.kind), talkInput.value);
  talkPhotoDrafts.set(talkKey(state.on.chatId, state.kind), talkPhotos);
}
// biome-ignore lint/correctness/noUnusedVariables: tabs.js가 부른다
function talkRestore(chatId, kind) {
  talkField().value = talkDrafts.get(talkKey(chatId, kind)) ?? '';
  talkPhotos = talkPhotoDrafts.get(talkKey(chatId, kind)) ?? [];
  talkUnpasted = '';
}

const talkBusy = () => Boolean(state.job?.chatId && state.job.state === 'working');
/** 보낼 글: 모은 메모가 있으면 함께 */
const talkSay = () => noteFields(talkInput.value.trim(), noteFresh(noteReady()));
const talkLong = () => talkInput.value.length > ASK_MAX || talkSay().text.length > ASK_MAX;
/** 지금 보낼 수 있나 */
const talkCan = () =>
  (talkInput.value.trim() !== '' || noteReady().length > 0 || talkPhotos.length > 0) &&
  talkPhotos.every((p) => p.output) &&
  !talkLong() &&
  state.job?.state !== 'sending' &&
  !rivalOpen() &&
  (Boolean(state.on.chatId) || placeReady());

/** Alt+Enter(redirect)는 하던 일을 멈추고 이 말로 바꾼다 (H4h). 하는 중이 아니면 그냥 보내기 */
function talkGo(redirect = false) {
  if (!talkCan()) return;
  const notes = noteReady();
  const more = redirect && talkBusy() ? { redirect: true } : {};
  const photos = talkPhotos.length > 0 ? { photos: talkPhotos.map((p) => p.output) } : {};
  send({
    type: 'job',
    do: 'send',
    ...talkSay(),
    ...more,
    ...placeWish(),
    ...photos,
    ...tuneWish(),
  });
  noteSent(notes);
  talkInput.value = '';
  talkPhotos = [];
  talkDrafts.delete(talkKey(state.on.chatId, state.kind));
  state.follow = true;
  render();
}

function talkGrow() {
  talkInput.style.height = 'auto';
  talkInput.style.height = `${Math.min(talkInput.scrollHeight, 200)}px`;
}

/** 붙이지 못한 까닭을 입력 칸 위에. 빈 글이면 지운다 */
function talkWhy(why) {
  if (why === '' && talkUnpasted === '') return;
  talkUnpasted = why;
  render();
}
const talkAddPhotos = (files) => photoAdd(talkPhotos, files, render);

function talkField() {
  if (!talkInput) {
    talkInput = h('textarea', {
      class: 'box-in',
      rows: 1,
      'aria-label': 'Moda에게 할 말',
      oninput: () => {
        talkGrow();
        if (talkUnpasted || talkLong() !== talkOver) {
          talkOver = talkLong();
          talkUnpasted = '';
          render();
        }
        document.querySelector('.box .acts')?.replaceWith(talkActs());
      },
      onkeydown: (e) => {
        // 한글을 조합하는 중의 Enter는 글자를 끝내는 것이다 (WebKit은 229로만 알린다)
        if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
        e.preventDefault();
        talkGo(e.altKey);
      },
    });
    pasteOn(talkInput, talkWhy, talkAddPhotos);
  }
  const t = state.job;
  talkInput.placeholder = rivalOpen()
    ? '후보를 고르면 이어서 말할 수 있어요'
    : talkBusy()
      ? '이어서 말하기'
      : t?.state === 'question'
        ? '답하기'
        : t?.chatId
          ? '이어서 말하기'
          : state.kind === 'code'
            ? '이 폴더에서 할 일'
            : '이 컴퓨터의 화면에서 할 일';
  return talkInput;
}

/** 사진 고르기. 붙여 넣기 · 끌어다 놓기와 같은 데로 간다. 옛 서버면 없다 */
function talkPhotoButton() {
  if (!TUNE.can) return null;
  return iconButton('photo', '사진 붙이기', () => {
    const input = h('input', { type: 'file', accept: 'image/*', multiple: true });
    input.addEventListener('change', () => talkAddPhotos([...input.files]).then(talkWhy));
    input.click();
  });
}

/** 보내기 하나. 일하는 중이면 도는 Moda가 읽고 더할지 바꿀지 스스로 정한다 (5g-2장). 멈춤은 위 머리에 */
function talkActs() {
  return h(
    'div',
    { class: 'acts' },
    talkPhotoButton(),
    tuneChip(),
    h(
      'button',
      {
        class: 'btn accent go',
        type: 'button',
        'aria-label': '보내기',
        disabled: !talkCan(),
        onclick: () => talkGo(),
      },
      icon('up', 16, 2.2),
    ),
  );
}

/** **굵게** · `코드`만 살린다. 나머지 md 표시는 빼고 글로 */
function answerText(raw) {
  const text = String(raw ?? '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1');
  return text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/).map((part) => {
    if (/^\*\*.+\*\*$/.test(part)) return h('b', null, part.slice(2, -2));
    if (/^`.+`$/.test(part)) return h('code', null, part.slice(1, -1));
    return part;
  });
}

/** | 칸 | 칸 | 줄들. 둘째 줄이 구분선이면 첫 줄이 머리다 */
function answerTable(text) {
  const rows = text
    .trim()
    .split('\n')
    .map((line) => line.replace(/^\||\|\s*$/g, '').split('|'));
  const head = rows[1]?.every((c) => /^\s*:?-+:?\s*$/.test(c));
  const cells = (tag, row) => row.map((c) => h(tag, null, answerText(c.trim())));
  return h(
    'div',
    { class: 'table', tabindex: '0' },
    h(
      'table',
      null,
      head && h('thead', null, h('tr', null, cells('th', rows[0]))),
      h(
        'tbody',
        null,
        rows.slice(head ? 2 : 0).map((row) => h('tr', null, cells('td', row))),
      ),
    ),
  );
}

/** 코드 묶음과 표는 폭을 지키는 칸에, 나머지는 글로 */
function answerBlocks(text) {
  return text
    .split(/(^```[^\n]*\n[\s\S]*?(?:^```[ \t]*$|(?![\s\S]))|(?:^\|.*(?:\n|(?![\s\S])))+)/m)
    .filter((part) => part?.trim())
    .map((part) => {
      if (part.startsWith('```'))
        return h(
          'pre',
          { tabindex: '0' },
          part.replace(/^```[^\n]*\n/, '').replace(/\n?```[ \t]*$/, ''),
        );
      if (part.startsWith('|')) return answerTable(part);
      return h('div', null, answerText(part.replace(/^\n+|\n+$/g, '')));
    });
}

const webLinkButton = (label, chatId, main = false) =>
  h(
    'button',
    { class: main ? 'link main' : 'link', type: 'button', onclick: () => openWeb(chatId) },
    label,
    icon('out', 13, 2),
  );

function talkLine(l, chatId) {
  const text = String(l.text ?? '');
  // 메모에 붙은 코드는 코드로 보인다. 그 밖의 글은 쓴 그대로
  if (l.kind === 'me')
    return [
      photoSaid(l),
      h(
        'div',
        { class: 'me' },
        text
          .split(/^(`{3,})\n([\s\S]*?)\n\1(?:\n|$)/m)
          .map((part, i) =>
            i % 3 === 0 ? part : i % 3 === 2 && h('pre', { tabindex: '0' }, part),
          ),
      ),
      SAY[l.say] && h('div', { class: `me-say ${l.say}`, role: 'status' }, SAY[l.say]),
    ];
  if (l.kind === 'progress') return h('div', { class: 'did' }, text);
  const long = l.kind === 'final' && text.length > ANSWER_MAX;
  const shown = long ? `${text.slice(0, ANSWER_MAX).trimEnd()}…` : text;
  return [
    h(
      'div',
      { class: `a ${l.kind}` },
      l.kind === 'question' && h('b', { class: 'ask-t' }, '답을 기다려요'),
      answerBlocks(shown),
    ),
    long && webLinkButton('전체는 웹에서 보기', chatId),
  ];
}

/** 한 일은 한 줄로 접는다. 누르면 펴고, 일하는 중이면 마지막 줄은 늘 보인다 */
const talkOpen = new Set();
function talkDid(did, chatId, last) {
  const key = `${chatId}:${did[0].at}`;
  const open = talkOpen.has(key);
  return [
    h(
      'button',
      {
        class: 'wk',
        type: 'button',
        'aria-expanded': open ? 'true' : 'false',
        onclick: () => {
          if (open) talkOpen.delete(key);
          else talkOpen.add(key);
          render();
        },
      },
      `한 일 ${did.length}개`,
      icon(open ? 'down' : 'right', 13),
    ),
    (open ? did : last ? did.slice(-1) : []).map((l) => talkLine(l, chatId)),
  ];
}

function talkLines(lines, t) {
  const out = [];
  let did = [];
  const flush = (last = false) => {
    if (did.length > 0) out.push(talkDid(did, t.chatId, last));
    did = [];
  };
  for (const [i, l] of lines.entries()) {
    if (l.kind === 'progress') did.push(l);
    else {
      flush();
      out.push(talkLine(l, t.chatId), labelCards(lines, i, t));
    }
  }
  flush(t.state === 'working');
  return out;
}

/** 지금 하는 일 한 줄과 쓰는 중인 글 */
function talkLive(t) {
  if (t.state !== 'working' || rivalOpen()) return null;
  const last = t.lines.at(-1);
  const doing = t.live?.doing || (last?.kind === 'me' ? '생각하는 중' : '');
  return [
    doing && h('div', { class: 'did on' }, doing),
    t.live?.text && h('div', { class: 'a' }, h('span', { class: 'live' }, answerText(t.live.text))),
  ];
}

function helloView() {
  return h(
    'div',
    { class: 'hello' },
    h('div', { class: 'big' }, OdPixel.face(3)),
    h(
      'div',
      { class: 'h1' },
      state.kind === 'code' ? '어떤 코드를 고칠까요?' : '화면에서 무엇을 할까요?',
    ),
    h(
      'div',
      { class: 'try' },
      EXAMPLES[state.kind].map((text) =>
        h(
          'button',
          {
            type: 'button',
            onclick: () => {
              talkField().value = text;
              render();
              talkInput.focus();
            },
          },
          text,
        ),
      ),
    ),
    state.kind === 'code' &&
      frameTodos() > 0 &&
      setupButton(`모인 할 일 ${frameTodos()}개 보기`, () => {
        state.view = 'todos';
        render();
      }),
  );
}

// biome-ignore lint/correctness/noUnusedVariables: app.js의 render가 부른다
function talkView() {
  const t = state.job;
  const lines = Array.isArray(t?.lines) ? t.lines : [];
  const pv = state.preview;
  const cards = [
    setupPending() && setupView(),
    answerCards(),
    waitCards(),
    askCards(),
    autoAskView(),
  ]
    .flat(3)
    .filter(Boolean);
  const error = t?.error
    ? `${TALK_ERROR[t.error] ?? '보내지 못했어요'}${t.error === 'refused' && t.message ? ` · ${t.message}` : ''}`
    : talkUnpasted ||
      (talkInput && talkLong()
        ? TALK_ERROR[noteReady().length > 0 ? 'notes_long' : 'too_long']
        : '');
  return [
    h(
      'div',
      { class: 'body talk', 'data-keep': 'talk' },
      cards.length > 0 && h('div', { class: 'cards' }, cards),
      lines.length === 0 &&
        (t?.chatId
          ? t.error
            ? null
            : h('div', { class: 'empty' }, '불러오는 중…')
          : cards.length === 0 && helloView()),
      !t?.chatId && state.kind === 'desktop' && commandsCard(),
      lines.length > 0 &&
        h(
          'div',
          { class: 'log', role: 'log', 'aria-label': 'Moda와 나눈 대화' },
          talkLines(lines, t),
          talkLive({ ...t, lines }),
          rivalTalk(),
          pageOffer(t.chatId),
          t.spent && h('div', { class: 'did spent' }, t.spent),
          t.state === 'approval' && webLinkButton('웹에서 승인하기', t.chatId, true),
        ),
    ),
    error && h('div', { class: 'line bad', role: 'alert' }, error),
    pv.on &&
      h(
        'div',
        { class: 'line pv' },
        h('span', null, pv.skipped > 0 ? `미리 본 동작 ${pv.skipped}개` : '미리 보기 켜짐'),
        pv.skipped > 0 &&
          t?.chatId &&
          setupButton(
            '이대로 하기',
            () => {
              // 미리 보기를 끄고 같은 대화에 다시 시킨다
              send({ type: 'preview', on: false });
              send({ type: 'job', do: 'send', text: '미리 본 대로 해 줘', ...placeWish() });
            },
            true,
          ),
        setupButton('끄기', () => send({ type: 'preview', on: false })),
      ),
    placeNote(),
    overlapCards(),
    rivalPick(),
    jobAsks()
      ? h(
          'div',
          { class: 'box' },
          tuneMenu(),
          noteBar(),
          talkPhotos.length > 0 && h('div', { class: 'pics' }, photoRow(talkPhotos, render)),
          talkField(),
          h('div', { class: 'box-ft' }, h('div', { class: 'chips' }, placeChips()), talkActs()),
        )
      : h(
          'div',
          { class: 'line' },
          h(
            'span',
            null,
            `${WORK_FROM[jobItem().from]} 시작한 일이에요. 이어서 말하기는 웹에서 해요`,
          ),
          webLinkButton('웹에서 열기', t.chatId),
        ),
  ];
}
