// 화면을 보는 모델의 답 (V1, docs/허브.md 5m장): { say, do: [명령 1~6개], done, stuck, read?, sent?, step?, play? }. 모양은 prompts-hub-pilot.md.
// 모르는 명령 · 틀린 자리는 버리지 않고 답 전체를 못 읽은 것으로 본다: 앞 명령만 하고 뒤가 빠지면 엉뚱한 화면이 된다

export type Box = readonly [number, number, number, number];

export type PilotAct =
  | { kind: 'click' | 'double'; x: number; y: number; on: string }
  /** 이름으로 누르기 (배운 순서, D1c-2). row는 같은 이름이 여럿일 때 그 줄의 글, from은 고르는 목록의 이름, check는 앞에서 멈춰 확인할 것 */
  | { kind: 'press'; on: string; row: string; check: boolean; from?: string }
  | { kind: 'scroll'; x: number; y: number; dy: number }
  | { kind: 'type'; text: string }
  | { kind: 'key'; key: string; why: string }
  | { kind: 'wait'; ms: number }
  /** 그 부분만 크게 보기: 지금 사진의 [왼쪽, 위, 오른쪽, 아래] (V5a) */
  | { kind: 'zoom'; box: Box }
  /** 목록의 탭 번호로 · 앱 열기 (V3a) */
  | { kind: 'tab'; n: number }
  | { kind: 'open'; app: string }
  /** 페이지를 글로 보는 길에서만 하는 것 (8n-4장): 오른쪽 클릭 · 파일 넣기 · 끌어서 옮기기 */
  | { kind: 'right' | 'file'; on: string }
  | { kind: 'drag'; on: string; to: string }
  /** 보내기: at이 null이면 Enter로, 아니면 그 자리를 눌러서 */
  | { kind: 'send'; at: { x: number; y: number } | null; to: string; text: string };

export interface PilotAnswer {
  /** 지금 무엇을 왜 하는지 한 줄 (사람에게 보인다) */
  readonly say: string;
  readonly acts: readonly PilotAct[];
  readonly done: boolean;
  readonly stuck: string | null;
  /** 할 일이 읽기일 때 읽은 글과 대화 상대 (V4) */
  readonly read: { readonly with: string; readonly text: string } | null;
  /** 보낸 뒤 대화창에서 본 내 마지막 말. 안 보이면 '' (V5a) */
  readonly sent: string | null;
  /** 단계로 나눈 일에서 지금 하는 단계 (1부터, D1b) */
  readonly step: number | null;
  /** 배운 순서를 이번 일의 값으로 채운 것. go는 확인했으니 이어서 (D1c-2) */
  readonly play: readonly PilotAct[] | 'go' | null;
}

const ACTS_MAX = 6;
const PLAY_MAX = 40;
const TEXT_MAX = 4000;
const WAIT_MAX = 3000;
/** 읽은 글은 이만큼. 넘으면 앞(오래된 말)을 버린다 */
const READ_MAX = 3000;

/** 답이 오지 않음 · 읽지 못한 답 */
export const NO_ANSWER = '화면을 보는 모델이 답하지 못했어요';
export const TIME_UP = '시간이 다 됐어요';
export const UNREADABLE = {
  text: '답의 모양이 틀렸습니다. 정한 JSON 하나로만 답하세요.',
  failed: 'unreadable',
};

export type Raw = Readonly<Record<string, unknown>>;

/** 답 글 → 명령. 못 읽으면 null */
export function readPilot(text: string): PilotAnswer | null {
  const raw = readJson(text);
  if (!raw) return null;
  const list = raw.do === undefined ? [] : raw.do;
  if (!Array.isArray(list)) return null;
  const acts = list.slice(0, ACTS_MAX).map((one) => act((one ?? {}) as Raw));
  const play = playing(raw.play);
  if (acts.some((a) => a === null) || play === undefined) return null;
  return {
    ...readSaid(raw),
    acts: acts as PilotAct[],
    done: raw.done === true && play === null,
    sent: typeof raw.sent === 'string' ? raw.sent.trim().slice(0, TEXT_MAX) : null,
    play,
  };
}

/** 답에서 JSON 객체 하나. 없으면 null */
export function readJson(text: string): Raw | null {
  try {
    return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
  } catch {
    return null;
  }
}

/** 명령 말고 한 말: 화면으로 보든 글로 보든 같다 */
export function readSaid(raw: Raw): Pick<PilotAnswer, 'say' | 'stuck' | 'read' | 'step'> {
  return {
    say: word(raw.say, 80),
    stuck: word(raw.stuck, 300) || null,
    read: reading(raw.read),
    step: Number.isInteger(raw.step) && Number(raw.step) > 0 ? Number(raw.step) : null,
  };
}

/** 순서는 이름 · 글 · 키로만. 하나라도 읽을 수 없으면 undefined (앞만 하고 뒤가 빠지면 틀린 값이 저장된다) */
function playing(raw: unknown): PilotAnswer['play'] | undefined {
  if (raw === undefined || raw === null || raw === false) return null;
  if (raw === 'go') return 'go';
  if (!Array.isArray(raw) || raw.length > PLAY_MAX) return undefined;
  if (raw.length === 0) return null;
  const acts = raw.map((one) => act((one ?? {}) as Raw));
  const ok = acts.every((a) => a !== null && ['press', 'type', 'key'].includes(a.kind));
  return ok ? (acts as PilotAct[]) : undefined;
}

function reading(raw: unknown): PilotAnswer['read'] {
  if (raw === null || typeof raw !== 'object') return null;
  const { with: who, text } = raw as Raw;
  const read = { with: word(who, 60), text: typeof text === 'string' ? text.trim() : '' };
  return read.with || read.text ? { ...read, text: read.text.slice(-READ_MAX) } : null;
}

/** 기록 한 마디. 친 글은 싣지 않는다 (StepLabel과 같은 규칙) */
export function actLabel(act: PilotAct): string {
  switch (act.kind) {
    case 'press':
      return `"${act.on}" 누르기`;
    case 'click':
      return act.on ? `"${act.on}" 누르기` : `(${act.x}, ${act.y}) 누르기`;
    case 'double':
      return act.on ? `"${act.on}" 두 번 누르기` : `(${act.x}, ${act.y}) 두 번 누르기`;
    case 'scroll':
      return act.dy >= 0 ? '내리기' : '올리기';
    case 'type':
      return `글 ${act.text.length}자 쓰기`;
    case 'key':
      return `${act.key} 키`;
    case 'wait':
      return '기다리기';
    case 'zoom':
      return '크게 보기';
    case 'tab':
      return `${act.n}번 탭으로`;
    case 'open':
      return `${act.app} 열기`;
    case 'right':
      return `"${act.on}" 오른쪽 클릭`;
    case 'file':
      return `"${act.on}"에 파일 넣기`;
    case 'drag':
      return `"${act.on}"을(를) "${act.to}"(으)로 끌기`;
    case 'send':
      return `${act.to || '지금 창'}에 보내기`;
  }
}

function act(raw: Raw): PilotAct | null {
  for (const kind of ['click', 'double'] as const) {
    if (raw[kind] === undefined) continue;
    const p = spot(raw[kind]);
    return p && { kind, ...p, on: word(raw.on, 80) };
  }
  if (raw.press !== undefined) {
    const on = word(raw.press, 200);
    return on ? { kind: 'press', on, row: word(raw.row, 200), check: raw.check === true } : null;
  }
  if (raw.scroll !== undefined) {
    const p = spot(raw.scroll);
    const dy = Array.isArray(raw.scroll) ? raw.scroll[2] : null;
    return p && typeof dy === 'number' && Number.isFinite(dy) ? { kind: 'scroll', ...p, dy } : null;
  }
  if (typeof raw.type === 'string')
    return raw.type.length > 0 && raw.type.length <= TEXT_MAX
      ? { kind: 'type', text: raw.type }
      : null;
  if (typeof raw.key === 'string')
    return { kind: 'key', key: keyName(raw.key), why: word(raw.for, 20) };
  if (typeof raw.wait === 'number' && raw.wait >= 0)
    return { kind: 'wait', ms: Math.min(raw.wait, WAIT_MAX) };
  if (raw.zoom !== undefined) {
    const box = corners(raw.zoom);
    return box && { kind: 'zoom', box };
  }
  if (raw.tab !== undefined)
    return Number.isInteger(raw.tab) ? { kind: 'tab', n: Number(raw.tab) } : null;
  if (raw.open !== undefined) {
    const app = word(raw.open, 100);
    return app ? { kind: 'open', app } : null;
  }
  if (raw.send !== undefined) {
    const at = typeof raw.send === 'string' ? null : spot(raw.send);
    if (typeof raw.send !== 'string' && !at) return null;
    return { kind: 'send', at, to: word(raw.to, 60), text: word(raw.text, 200) };
  }
  return null;
}

function spot(raw: unknown): { x: number; y: number } | null {
  if (!Array.isArray(raw)) return null;
  const [x, y] = raw;
  const ok = typeof x === 'number' && typeof y === 'number' && Number.isFinite(x + y);
  return ok ? { x, y } : null;
}

function corners(raw: unknown): Box | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const [a, b, c, d] = raw.map((v) => (typeof v === 'number' ? v : Number.NaN)) as unknown as Box;
  if (!Number.isFinite(a + b + c + d)) return null;
  return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
}

/** 모델이 쓰는 키 이름(Control · ArrowDown)을 손가락의 이름으로 */
function keyName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/\bcontrol\b/, 'ctrl')
    .replace(/\b(meta|command|super)\b/, 'cmd')
    .replace(/\boption\b/, 'alt')
    .replace(/\breturn\b/, 'enter')
    .replace(/\besc\b/, 'escape')
    .replace(/\barrow(up|down|left|right)\b/, '$1');
}

export function word(raw: unknown, max: number): string {
  return typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}
