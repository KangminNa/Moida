// 입력 칸에 글 넣기 (O.D 대화창 · 앱의 대화 탭, docs/허브.md 5p-2장). md 같은 글 파일을 복사해 붙이거나 끌어다 놓으면 글로 들어간다.
// 사진은 글 대신 붙인다 (photos.js, 5d-9장). 넘치는 글은 자르지 않고 넣지 않는다: 까닭을 say로 알린다. buddy-chat.js · talk.js보다 먼저 읽힌다
const ASK_MAX = 8000;
const PASTE_NAME = /\.(md|markdown|txt|csv|tsv|json|ya?ml|log|html?|xml|srt)$/i;
const PASTE_BYTES = 2 * 1024 * 1024;

/** UTF-8 · UTF-16(표시가 있을 때) · EUC-KR. 글이 아니면 null */
function pasteDecode(bytes) {
  const wide =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : null;
  for (const name of wide ? [wide] : ['utf-8', 'euc-kr'])
    try {
      const text = new TextDecoder(name, { fatal: true }).decode(bytes);
      return text.includes('\0') ? null : text;
    } catch {
      // 다음 글자표로
    }
  return null;
}

/** 다 들어가지 않으면 까닭, 들어가면 빈 글 */
function pasteOver(field, text) {
  const length = field.value.length - (field.selectionEnd - field.selectionStart) + text.length;
  if (length > ASK_MAX)
    return `${ASK_MAX.toLocaleString('ko-KR')}자까지예요 (넣으려는 글까지 ${length.toLocaleString('ko-KR')}자). 긴 글은 웹에서 파일로 붙여 주세요`;
  return '';
}

/** 커서 자리에 넣는다. 다 들어가지 않으면 그대로 두고 까닭을 돌려준다 */
function pasteInto(field, text) {
  const why = pasteOver(field, text);
  if (why) return why;
  field.setRangeText(text, field.selectionStart, field.selectionEnd, 'end');
  field.dispatchEvent(new Event('input', { bubbles: true }));
  return '';
}

async function pasteFiles(field, files, photos) {
  const pics = files.filter(isPhoto);
  const whys = [pics.length > 0 ? photos(pics) : ''];
  whys.push(
    pasteTexts(
      field,
      files.filter((f) => !isPhoto(f)),
    ),
  );
  return (await Promise.all(whys)).find(Boolean) ?? '';
}

async function pasteTexts(field, files) {
  for (const file of files) {
    if (!PASTE_NAME.test(file.name)) return '글 파일(md · txt · csv 등)과 사진만 붙일 수 있어요';
    if (file.size > PASTE_BYTES) return '2MB가 넘는 파일이에요';
    const text = pasteDecode(new Uint8Array(await file.arrayBuffer()));
    if (text === null) return '글로 읽을 수 없는 파일이에요';
    const why = pasteInto(field, text);
    if (why) return why;
  }
  return '';
}

/** 칸에 붙여 넣기 · 끌어다 놓기를 단다. say(까닭)은 넣었으면 빈 글로, photos(사진들)은 까닭을 돌려주게 부른다 */
// biome-ignore lint/correctness/noUnusedVariables: buddy-chat.js · talk.js가 부른다
function pasteOn(field, say, photos) {
  field.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files ?? [])];
    const text = e.clipboardData?.getData('text/plain') ?? '';
    // 문서에서 복사하면 글과 그림이 함께 온다: 글 파일이 없고 글이 있으면 글을 붙인다.
    // 파일을 복사하면 글이 그 이름인 화면이 있다
    const named = files.some((f) => text.trim().split('\n').includes(f.name));
    if (files.some((f) => PASTE_NAME.test(f.name)) || (files.length > 0 && (!text || named))) {
      e.preventDefault();
      pasteFiles(field, files, photos).then(say);
      return;
    }
    // 들어가는 글은 브라우저가 붙인다 (되돌리기가 남는다)
    const why = pasteOver(field, text);
    if (why) e.preventDefault();
    say(why);
  });
  field.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types.includes('Files')) e.preventDefault();
  });
  field.addEventListener('drop', (e) => {
    const files = [...(e.dataTransfer?.files ?? [])];
    if (files.length === 0) return;
    e.preventDefault();
    pasteFiles(field, files, photos).then(say);
  });
}
