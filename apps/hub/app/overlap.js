// 같은 파일을 고치는 다른 세션 (docs/허브.md 5p-6). core의 overlaps{items[{id, session, chatId, who, title, computer, risk, files, at, seen, told}]}.
// 막지 않고 알리기만 한다: 연 작업의 입력 칸 위에 카드, 작업 목록에 수, 바뀐 파일 줄에 누가 고치는지. app.js보다 먼저 읽힌다
const overlapItems = () => state.overlaps?.items ?? [];

/** 연 작업의 카드. 알겠어요를 누르면 카드만 치우고 목록의 수는 남는다 */
// biome-ignore lint/correctness/noUnusedVariables: talk.js가 부른다
function overlapCards() {
  const { chatId } = state.on;
  if (!chatId) return null;
  return overlapItems()
    .filter((o) => o.chatId === chatId && !o.seen)
    .map((o) => {
      const ago = jobAgo(o.at);
      const when = /[분간]$/.test(ago) ? `${ago} 전` : ago;
      return h(
        'div',
        { class: 'overlap', role: 'status' },
        h(
          'div',
          null,
          h('b', null, o.title),
          h('p', null, [o.computer, when, o.risk].filter(Boolean).join(' · ')),
          o.told && h('p', null, 'Moda에게도 알렸어요'),
        ),
        h(
          'span',
          null,
          setupButton('바뀐 줄 보기', () => paneDiff(o.files[0])),
          setupButton('알겠어요', () => send({ type: 'overlapOk', id: o.id })),
        ),
      );
    });
}

/** 목록의 한 줄에 붙는 "같은 파일 2개" */
// biome-ignore lint/correctness/noUnusedVariables: jobs.js · direct.js가 부른다
function overlapCount(mine) {
  const files = new Set(
    overlapItems()
      .filter(mine)
      .flatMap((o) => o.files),
  );
  return files.size > 0 && h('span', { class: 'overlap-n' }, `같은 파일 ${files.size}개`);
}

/** 연 작업의 바뀐 파일을 함께 고치는 쪽 ("지은도 고치는 중") */
// biome-ignore lint/correctness/noUnusedVariables: side.js가 부른다
const overlapWho = (path) =>
  overlapItems().find((o) => o.chatId === state.on.chatId && o.files.includes(path))?.who;
