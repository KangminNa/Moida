import { isMap, type Json, type JsonMap, readBody, type SiteCall } from './site-call';

// 요청 하나가 읽기인가 (docs/허브.md 8o장). 읽는 것이 분명할 때만 읽기다: 바꾸는 말이 있거나 모르겠으면 저장하지 않는다.
// 모델에게 묻지 않는다. 모델은 여기서 읽기로 판단한 것 가운데서 고를 뿐이다

/** null이면 읽기, 아니면 저장하지 않는 까닭 */
export type Refusal = 'changes' | 'unsure' | 'no_answer' | 'secret';

const set = (words: string) => new Set(words.split(/\s+/).filter(Boolean));

/** 어디에 있든 바꾸는 말 */
const CHANGE = set(`
  delete del remove rm rmv erase destroy purge truncate wipe update upd updt modify mod edit insert ins
  save store put patch write create make add append submit send resend dispatch upload register reg
  regist enroll signup login logout logoff signin signout refresh renew revoke grant reset restore recover
  undo redo mark unmark ack acknowledge dismiss toggle switch change chg set unset assign unassign approve
  reject deny accept decline confirm cancel withdraw pay purchase buy checkout refund charge transfer
  invite join quit kick ban unban mute unmute follow unfollow subscribe unsubscribe like unlike dislike
  vote unvote rate pin unpin star unstar bookmark unbookmark favorite unfavorite archive unarchive hide unhide
  move copy clone merge rename reorder publish unpublish deploy enable disable activate deactivate lock unlock
  start stop pause resume run rerun exec execute proc process trigger invoke apply generate issue import
  heartbeat ping beat keepalive alive presence typing track tracking beacon collect telemetry analytics impression
  hit inc incr increment increase decrease visit download autosave sync flush clear empty close reopen complete finish
  claim reserve book redeem consume use pop push enqueue attach detach link unlink connect disconnect bind
  bump touch rotate regenerate verify validate impersonate reply comment react report seen readall unread
  sakje jeonsong deungrok sujeong jeojang chuga byeongyeong seungin banryeo chwiso
`);
/** 이름으로도 흔한 것: 주소의 앞쪽 폴더 이름으로 나오면 넘어가고, 하는 일 자리(마지막 말)에 나오면 바꾸는 말 */
const NOUN = set(`
  comment reply report link store book order issue process use import run track copy lock
  move link rate vote star bookmark favorite archive approve confirm reserve reg mod set put
  switch change make process proc visit charge transfer sync unread
`);
/** 읽는 말. 하는 일의 첫 말이거나 끝 말일 때 */
const READ = set(`
  get list search select sel find fetch query view show load retrieve inquiry inquire lookup detail details
  info count cnt browse read page paging items summary stat stats status history suggest autocomplete
  aggregate availability timeline
  mokrok johoe geomsaek sangse
`);
/** 읽는 말로 시작해도 이것이 있으면 바꾼다 (getAndDelete · viewCountUp) */
const DEEP = set(`
  delete del remove rm erase update upd insert ins save modify edit mark ack toggle write create
  proc process exec up inc incr increment check chk sakje sujeong jeojang deungrok
`);
/** 하는 일이 적히는 칸의 이름 */
const ACTION = set(
  'mode cmd command act action method op operation func function proc job task do fn svc service',
);
/** 찾는 말 · 줄 세우기: 값이 무엇이든 하는 일이 아니다 */
const FREE = set(
  'q query keyword search word term text filter sort order orderby sortby sidx sord fields include expand',
);
/** 켜도 보는 것만 달라지는 표시 */
const LOOKS = set(
  'include with only is has asc desc recursive deep detail pretty compact exact hidden all my mine',
);
/** 1이 번호로 흔한 칸 */
const NUMBERED = set(`
  page p pg pageno pageindex pagenum no num id idx seq sn cd code cat category type kind tab group level depth
  grade status state start offset limit size rows count month day year week floor dept version v lang board menu
`);
/** 답에서 결과 알림일 뿐인 칸 */
const RECEIPT = set(`
  code status msg message success ok result error errors errorcode errormsg resultcode resultmsg
  resultmessage timestamp time trace traceid requestid servertime
`);
/** 답에 이것이 있으면 무엇을 바꾼 결과다 */
const DONE =
  /^(affected|updated|deleted|inserted|created|saved|removed|changed|processed|modified|marked)(rows?|counts?|cnt|ids?|items?)?$|^(rows?affected|jobid|taskid|exportid|readcount|markedcount)$/;
/** 흔한 화면의 이름 */
const SCREEN = /^(me|profile|menu|config|dashboard|calendar|feed|home|inbox|today|latest|current)$/;
const SECRET =
  /^(access|refresh|id|auth|session|csrf)?_?token$|password|passwd|^secret|apikey|^jwt$/;

/** 이름을 말로 나눈다: selectNoteList.do → select note list */
export function words(name: string): string[] {
  return name
    .replace(/(ajax|json)?\.(do|jsp|asp|aspx|php|nhn|json|action|html?|ajax|api|cgi)$/i, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z가-힣]+/)
    .filter(Boolean);
}

const flat = (name: string) => words(name).join('');
const isId = (part: string) => /\d/.test(part) && !/^v\d+$/i.test(part);

type Sense = 'read' | 'change' | 'none';

/** 하는 일을 적은 이름 하나 (주소의 마지막 말 · action 칸의 값) */
function sense(name: string): Sense {
  const list = words(name);
  const [first] = list;
  const last = list.at(-1);
  if (!first || !last) return 'none';
  if (READ.has(first)) {
    // readAll: 모두 읽음으로 바꾼다. getAll은 읽는다
    if (first === 'read' && list.includes('all')) return 'change';
    return list.slice(1).some((w) => DEEP.has(w)) ? 'change' : 'read';
  }
  // commentList · approveList: 끝 말이 읽는 말이고 앞이 이름으로 흔한 말이면 읽기
  const about = READ.has(last);
  if (list.some((w) => CHANGE.has(w) && !(about && NOUN.has(w)))) return 'change';
  return about ? 'read' : 'none';
}

/** 앞쪽 폴더 이름: 이름으로 흔한 말은 넘어간다 */
function folder(name: string): Sense {
  return words(name).some((w) => CHANGE.has(w) && !NOUN.has(w)) ? 'change' : 'none';
}

function ofPath(path: string): Sense {
  const parts = path.split('/').filter(Boolean);
  const named = parts.filter((p) => !isId(p) || words(p).some((w) => w.length > 2));
  const last = named.at(-1);
  if (named.slice(0, -1).some((p) => folder(p) === 'change')) return 'change';
  if (!last) return 'none';
  // /notes/3/read · /threads/3/view: 3번을 읽음으로 바꾸거나 조회 수를 올린다. read.do?no=3은 읽는다
  if (/^(read|view)$/.test(last) && isId(parts.at(-2) ?? '')) return 'change';
  return sense(last);
}

/** 이름 · 값의 짝들: 하는 일을 적은 칸은 그 값을, 나머지는 이름이 바꾸는 말인지를 본다 */
function ofPairs(pairs: Iterable<readonly [string, unknown]>): Sense {
  let out: Sense = 'none';
  for (const [name, value] of pairs) {
    const key = flat(name);
    if (FREE.has(key)) continue;
    if (ACTION.has(key) && typeof value === 'string') {
      const now = action(value);
      if (now === 'change') return 'change';
      out = now === 'read' ? 'read' : out;
      continue;
    }
    const own = words(name);
    const [first = ''] = own;
    const on = /^(1|y|yes|true|on)$/i.test(String(value));
    // incView=1 · countYn=Y · delete=3. 시작 시각(start) 같은 이름은 넘어간다
    if (on && ((CHANGE.has(first) && !NOUN.has(first)) || /^count(yn|up)?$/.test(key)))
      return 'change';
    if (own.length === 1 && DEEP.has(first)) return 'change';
    if (/^(mark|set|do|is)read$/.test(key)) return 'change';
    if (typeof value === 'string' && /^[a-z]+$/i.test(value) && CHANGE.has(value.toLowerCase()))
      if (!NOUN.has(value.toLowerCase())) return 'change';
  }
  return out;
}

/** note.list · Message/getDetail · DELETE. 읽는 말이 없으면 모르는 일이라 change로 본다 */
function action(value: string): Sense {
  if (/^(post|put|patch|delete)$/i.test(value)) return 'change';
  if (/^get$/i.test(value)) return 'read';
  const parts = value.split(/[./:#]+/).filter(Boolean);
  if (parts.slice(0, -1).some((p) => folder(p) === 'change')) return 'change';
  return sense(parts.at(-1) ?? '') === 'read' ? 'read' : 'change';
}

/** GraphQL 요청 하나. GraphQL이 아니면 null */
function ofGraph(body: JsonMap): Sense | null {
  const text = typeof body.query === 'string' ? body.query.replace(/#[^\n]*/g, '').trim() : '';
  const graph = /^(query|mutation|subscription|fragment)\b|^\{/.test(text);
  if (!graph) return 'operationName' in body || 'extensions' in body ? 'change' : null;
  if (/(^|\})\s*(mutation|subscription)\b/.test(text)) return 'change';
  const roots = [...text.matchAll(/(?:^|\})\s*(?:query\b[^{]*)?\{\s*(?:\w+\s*:\s*)?(\w+)/g)];
  return roots.some((m) => CHANGE.has(words(m[1] ?? '')[0] ?? '')) ? 'change' : 'read';
}

/** 묶음 요청 안에 적힌 하는 일들: 하나라도 읽기가 아니면 change */
function inside(value: Json, depth = 0): Sense {
  if (depth > 4 || value === null || typeof value !== 'object') return 'none';
  if (Array.isArray(value)) {
    const all = value.map((v) => inside(v as Json, depth + 1));
    return all.includes('change') ? 'change' : all.includes('read') ? 'read' : 'none';
  }
  const map = value as JsonMap;
  const graph = ofGraph(map);
  if (graph) return graph;
  const own = ofPairs(Object.entries(map));
  if (own === 'change') return 'change';
  const deep = Object.entries(map)
    .filter(([name]) => !FREE.has(flat(name)))
    .map(([, v]) => inside(v, depth + 1));
  return deep.includes('change')
    ? 'change'
    : own === 'read' || deep.includes('read')
      ? 'read'
      : 'none';
}

/** 보낸 것만 보고. 부르기 직전에 값을 채운 요청도 이것으로 다시 본다 */
export function asked(call: Pick<SiteCall, 'method' | 'url' | 'body'>): Refusal | null {
  if (call.method !== 'GET' && call.method !== 'POST') return 'changes';
  const url = new URL(call.url);
  const path = ofPath(decodeURIComponent(url.pathname));
  const query = ofPairs(url.searchParams);
  if (path === 'change' || query === 'change') return 'changes';
  if (call.method === 'GET') return switched(url.searchParams) ? 'unsure' : null;
  const body = readBody(call.body);
  if (!body) return call.body ? 'unsure' : path === 'read' ? null : 'unsure';
  const does = inside(body.value);
  if (does === 'change') return 'changes';
  return does === 'read' || path === 'read' || query === 'read' ? null : 'unsure';
}

/** track=1 · cnt=Y · peek=0: 켜고 끄는 표시인데 무엇을 켜는지 모른다. 쪽 · 분류 번호처럼 1이 흔한 칸은 넘어간다 */
function switched(params: URLSearchParams): boolean {
  return [...params].some(([name, value]) => {
    const own = words(name);
    if (own.some((w) => LOOKS.has(w))) return false;
    if (/^(y|n|yes|no|true|false|on|off)$/i.test(value)) return true;
    return /^[01]$/.test(value) && !own.some((w) => NUMBERED.has(w));
  });
}

/**
 * GET이 읽기라는 증거: 읽는 말, 여럿을 뜻하는 이름(/posts)과 그 아래 하나(/posts/3), 흔한 화면 이름.
 * 바꾸는 말이 없다는 것만으로는 모른다: /museum/stamp?hall=2는 도장을 찍고 목록을 준다.
 * 답이 목록으로 왔다는 것도 증거가 아니다 (재 본 수는 docs/허브.md 8o장)
 */
function shown(call: SiteCall): boolean {
  const url = new URL(call.url);
  const parts = decodeURIComponent(url.pathname).split('/').filter(Boolean);
  if (ofPath(url.pathname) === 'read' || ofPairs(url.searchParams) === 'read') return true;
  const last = parts.at(-1) ?? '';
  const owner = parts.at(-2) ?? '';
  if (isId(last)) return !isId(owner) && many(owner);
  return many(last) || SCREEN.test(words(last).join(''));
}

/** posts · notices · 읽는 말이 든 이름. address · status처럼 ss · us로 끝나는 것은 여럿이 아니다 */
function many(name: string): boolean {
  const last = words(name).at(-1) ?? '';
  return READ.has(last) || /[a-z]{2}[^su]s$/.test(last);
}

/** 답의 값이 든 칸 수. 목록은 5로 친다 */
function weight(value: Json, depth = 0): number {
  if (value === null || typeof value !== 'object') return 1;
  if (Array.isArray(value)) return value.length > 0 && typeof value[0] === 'object' ? 5 : 1;
  let n = 0;
  for (const [name, v] of Object.entries(value)) {
    const receipt = RECEIPT.has(flat(name)) && (v === null || typeof v !== 'object');
    if (!receipt && depth < 4) n += weight(v, depth + 1);
  }
  return n;
}

/** 답의 바깥 두 겹에 든 칸 이름 */
function outer(value: Json): string[] {
  if (!isMap(value)) return [];
  return Object.entries(value).flatMap(([k, v]) => [
    flat(k),
    ...(isMap(v) ? Object.keys(v).map(flat) : []),
  ]);
}

/** 읽기면 null */
export function refusal(call: SiteCall): Refusal | null {
  const no = asked(call);
  if (no) return no;
  if (call.answer === null || typeof call.answer !== 'object') return 'no_answer';
  const names = outer(call.answer);
  if (names.some((n) => SECRET.test(n))) return 'secret';
  if (names.some((n) => DONE.test(n))) return 'changes';
  if (call.method === 'GET' && !shown(call)) return 'unsure';
  const rich = weight(call.answer);
  // 개수 하나만 오는 읽기 (안 읽은 쪽지 수)
  const count = /count|cnt|unread|stat|summary/i.test(call.url) && call.method === 'GET';
  return rich >= 3 || (rich >= 1 && count) ? null : 'no_answer';
}
