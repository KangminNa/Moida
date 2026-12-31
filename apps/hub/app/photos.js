// 대화에 사진 붙이기 (docs/허브.md 5d-9장): 줄이고, 조각으로 나눠 core에 보내고, 붙인 것을 작은 그림으로 보인다.
// 앱 → core photo{do: part · drop, id, n, last, name, data} · core → 앱 photo{id, output, why}. 말과 함께 가는 것은 output(결과물의 id)이다.
// 앱 화면과 O.D 대화창이 함께 쓴다: paste.js · talk.js · buddy-chat.js보다 먼저 읽히고, send는 그 화면의 것을 쓴다.
// 붙인 사진들은 {id, state(sending · sent), output, thumb, name}의 배열이다
/** 서버 TaskRefs.PHOTOS_MAX · OutputPolicy.PHOTO_MAX와 같다 */
const PHOTOS_MAX = 4;
const PHOTO_BYTES = 10 * 1024 * 1024;
/** 긴 변. 웹(_lib/image-shrink.ts)과 같다 */
const PHOTO_SIDE = 2048;
const PHOTO_THUMB = 160;
/** 한 줄이 64KB를 넘지 않게 (껍데기의 MAX_LINE). base64가 끊기지 않는 3의 배수 */
const PHOTO_PART = 45_000;
/** 서버가 받는 형식. 나머지(HEIC 등)는 읽히면 바꿔 보낸다 */
const PHOTO_KEEP = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
/** 올리는 중인 사진 → 결과를 받을 곳 */
const photoWaits = new Map();
/** 이 화면에서 붙인 사진의 작은 그림 (결과물의 id → data URL). 보낸 뒤 대화에 보인다 */
const photoSeen = new Map();

const isPhoto = (file) => file.type.startsWith('image/') && file.type !== 'image/svg+xml';

function photoCanvas(bitmap, side) {
  const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** 보낼 것과 작은 그림. 다시 그리면 사진의 위치 · 기기 정보가 빠진다. 움직이는 GIF는 그대로 */
async function photoShrink(file) {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const thumb = photoCanvas(bitmap, PHOTO_THUMB).toDataURL('image/png');
    if (file.type === 'image/gif') return { blob: file, thumb };
    const canvas = photoCanvas(bitmap, PHOTO_SIDE);
    const as = (type) => new Promise((done) => canvas.toBlob(done, type, 0.85));
    let blob = await as('image/webp');
    // WebP로 그리지 못하는 화면(macOS)은 PNG를 준다
    if (blob?.type !== 'image/webp')
      blob = await as(file.type === 'image/png' ? 'image/png' : 'image/jpeg');
    const small = file.type === 'image/png' || file.type === 'image/webp';
    return { blob: !blob || (small && blob.size >= file.size) ? file : blob, thumb };
  } finally {
    bitmap.close();
  }
}

/** core로 보내고 결과를 기다린다. 못 올렸으면 까닭 */
async function photoUp(item, blob, name) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const last = Math.ceil(bytes.length / PHOTO_PART) - 1;
  const got = new Promise((done) => photoWaits.set(item.id, done));
  for (let n = 0; n <= last && photoWaits.has(item.id); n++) {
    const part = bytes.subarray(n * PHOTO_PART, (n + 1) * PHOTO_PART);
    const data = btoa(Array.from(part, (c) => String.fromCharCode(c)).join(''));
    send({ type: 'photo', do: 'part', id: item.id, n, last, name: name.slice(0, 100), data });
  }
  return got;
}

async function photoAddOne(items, file, changed) {
  const id = `p${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  const item = { id, state: 'sending', output: null, thumb: null, name: file.name || '사진' };
  items.push(item);
  changed();
  const failed = (why) => {
    if (items.includes(item)) items.splice(items.indexOf(item), 1);
    changed();
    return why;
  };
  let shrunk;
  try {
    shrunk = await photoShrink(file);
  } catch {
    return failed('읽을 수 없는 사진이에요');
  }
  if (!items.includes(item)) return '';
  if (!PHOTO_KEEP.includes(shrunk.blob.type)) return failed('보낼 수 없는 형식의 사진이에요');
  if (shrunk.blob.size > PHOTO_BYTES) return failed('사진은 10MB까지 붙일 수 있어요');
  item.thumb = shrunk.thumb;
  changed();
  const { output, why } = await photoUp(item, shrunk.blob, item.name);
  if (!output) return failed(why);
  item.state = 'sent';
  item.output = output;
  photoSeen.set(output, item.thumb);
  changed();
  return '';
}

/** 사진들을 붙인다. 붙이지 못한 것이 있으면 까닭을 돌려준다 */
// biome-ignore lint/correctness/noUnusedVariables: paste.js · talk.js가 부른다
async function photoAdd(items, files, changed) {
  const room = files.slice(0, PHOTOS_MAX - items.length);
  const whys = await Promise.all(room.map((f) => photoAddOne(items, f, changed)));
  const over = files.length > room.length ? `사진은 ${PHOTOS_MAX}장까지 붙일 수 있어요` : '';
  return whys.find(Boolean) ?? over;
}

// biome-ignore lint/correctness/noUnusedVariables: app.js · buddy.js가 부른다
function photoTake({ id, output, why }) {
  const done = photoWaits.get(id);
  photoWaits.delete(id);
  done?.({ output, why: why ?? '사진을 올리지 못했어요' });
}

/** core가 새로 떴다: 올리던 것은 사라졌다 */
// biome-ignore lint/correctness/noUnusedVariables: app.js · buddy.js가 부른다
function photoLost() {
  for (const id of [...photoWaits.keys()])
    photoTake({ id, output: null, why: '사진을 올리다 끊겼어요. 다시 붙여 주세요' });
}

function photoDrop(items, item, changed) {
  if (items.includes(item)) items.splice(items.indexOf(item), 1);
  if (photoWaits.has(item.id)) {
    send({ type: 'photo', do: 'drop', id: item.id });
    photoTake({ id: item.id, output: null, why: '' });
  }
  changed();
}

const photoImg = (src, alt) => {
  const img = document.createElement('img');
  img.src = src;
  img.alt = alt;
  return img;
};

/** 입력 칸 위의 작은 그림들과 빼는 단추 */
// biome-ignore lint/correctness/noUnusedVariables: talk.js · buddy-chat.js가 부른다
function photoRow(items, changed) {
  return items.map((item) => {
    const box = document.createElement('div');
    box.className = `pic ${item.state}`;
    box.title = item.name;
    if (item.thumb) box.append(photoImg(item.thumb, item.name));
    if (item.state === 'sending') box.setAttribute('aria-label', `${item.name} 올리는 중`);
    const off = document.createElement('button');
    off.type = 'button';
    off.textContent = '×';
    off.setAttribute('aria-label', `${item.name} 빼기`);
    off.addEventListener('click', () => photoDrop(items, item, changed));
    box.append(off);
    return box;
  });
}

/** 보낸 말에 붙은 사진: 이 화면에서 붙였으면 작은 그림, 아니면 몇 장인지. 없으면 null */
// biome-ignore lint/correctness/noUnusedVariables: talk.js · buddy-chat.js가 부른다
function photoSaid(line, tag = 'div') {
  if (!line.photos) return null;
  const row = document.createElement(tag);
  row.className = 'me-pics';
  const thumbs = (line.shots ?? []).map((id) => photoSeen.get(id)).filter(Boolean);
  if (thumbs.length === line.photos)
    row.append(...thumbs.map((src, i) => photoImg(src, `붙인 사진 ${i + 1}`)));
  else row.textContent = `사진 ${line.photos}장`;
  return row;
}
