// 작업 화면의 열린 세션 (C2 2026-12-18): 탭 · 나눔은 서버가 아니라 주소(?open=a,b&at=a&split=1&view=board&session=&pane=changes&part=&file=)에 둔다.
// 새로 고쳐도 그대로이고, 주소를 다른 창에 붙이면 같은 화면이 열린다

/** 한 번에 여는 탭 수 (넘으면 가장 오래된 것부터 닫는다) */
export const TABS_MAX = 8;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type WorkTabs = {
  open: readonly string[];
  /** 지금 보는 세션 (없으면 새 세션 칸) */
  at: string | null;
  /** 둘을 나란히 (지금 것과 그 옆 탭) */
  split: boolean;
  /** 세션 대신 진행판을 보는가 (O1, ?view=board). 열린 탭은 그대로 둔다 */
  board: boolean;
  /** 세션 대신 보는, 사람이 직접 연 세션 (허브.md 5p-7, ?session=). 서버에 모인 세션의 id */
  direct: string | null;
  /** 지금 세션에서 보는 것 (O3): 대화 · 바뀐 파일 · 폴더. 세션을 옮기면 대화로 */
  pane: WorkPane;
  /** 세션의 것 대신 보는 나눈 일의 사본 (O4a, 사본 id) */
  part: string | null;
  /** 그 안에서 연 파일 (작업 폴더에서의 경로) */
  file: string | null;
};

export type WorkPane = 'chat' | 'changes' | 'files';

/** 주소의 값을 읽는다: 대화 id만, 겹침 없이, 많아야 TABS_MAX개 */
export function readTabs(params: URLSearchParams): WorkTabs {
  const open = [
    ...new Set(
      (params.get('open') ?? '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter((s) => UUID.test(s)),
    ),
  ].slice(-TABS_MAX);
  const at = params.get('at')?.toLowerCase() ?? null;
  const pane = params.get('pane');
  const part = params.get('part')?.toLowerCase() ?? '';
  const direct = params.get('session')?.toLowerCase() ?? '';
  return {
    open,
    at: at && open.includes(at) ? at : (open.at(-1) ?? null),
    split: params.get('split') === '1',
    board: params.get('view') === 'board',
    direct: UUID.test(direct) ? direct : null,
    pane: pane === 'changes' || pane === 'files' ? pane : 'chat',
    part: UUID.test(part) ? part : null,
    file: params.get('file') || null,
  };
}

/** 주소의 값으로 (다른 값은 그대로 두고 이것만 바꾼다) */
export function writeTabs(params: URLSearchParams, tabs: WorkTabs): URLSearchParams {
  const next = new URLSearchParams(params);
  for (const key of ['open', 'at', 'split', 'view', 'session', 'pane', 'part', 'file'])
    next.delete(key);
  if (tabs.open.length > 0) next.set('open', tabs.open.join(','));
  if (tabs.at) next.set('at', tabs.at);
  if (tabs.split) next.set('split', '1');
  if (tabs.board) next.set('view', 'board');
  if (tabs.direct) next.set('session', tabs.direct);
  if ((tabs.at || tabs.direct) && tabs.pane !== 'chat') {
    next.set('pane', tabs.pane);
    if (tabs.part) next.set('part', tabs.part);
    if (tabs.file) next.set('file', tabs.file);
  }
  return next;
}

/** 세션 하나를 열고 그것을 본다 (이미 열려 있으면 보기만) */
export function openTab(tabs: WorkTabs, id: string): WorkTabs {
  const open = tabs.open.includes(id) ? tabs.open : [...tabs.open, id].slice(-TABS_MAX);
  const same = tabs.at === id && !tabs.direct;
  return {
    ...tabs,
    open,
    at: id,
    board: false,
    direct: null,
    pane: same ? tabs.pane : 'chat',
    part: same ? tabs.part : null,
    file: same ? tabs.file : null,
  };
}

/** 사람이 직접 연 세션을 본다. 열린 탭은 그대로 둔다 */
export function openDirect(tabs: WorkTabs, id: string): WorkTabs {
  return { ...tabs, board: false, direct: id, pane: 'chat', part: null, file: null };
}

/** 진행판 · 직접 연 세션을 닫고 열어 둔 작업으로 돌아간다 */
export function closeView(tabs: WorkTabs): WorkTabs {
  const at = tabs.at ?? tabs.open.at(-1) ?? null;
  const kept = tabs.direct ? { pane: 'chat' as const, part: null, file: null } : {};
  return { ...tabs, board: false, direct: null, at, ...kept };
}

/** 탭 하나를 닫는다. 보던 것이면 그 옆(앞이 없으면 뒤)을 본다 */
export function closeTab(tabs: WorkTabs, id: string): WorkTabs {
  const i = tabs.open.indexOf(id);
  if (i < 0) return tabs;
  const open = tabs.open.filter((x) => x !== id);
  const at = tabs.at === id ? (open[Math.max(0, i - 1)] ?? null) : tabs.at;
  const left = at === tabs.at ? tabs : { pane: 'chat' as const, part: null, file: null };
  return {
    ...tabs,
    open,
    at,
    split: tabs.split && open.length > 1,
    pane: left.pane,
    part: left.part,
    file: left.file,
  };
}

/** 나란히 볼 옆 탭: 지금 것 다음, 끝이면 앞 */
export function besideOf(tabs: WorkTabs): string | null {
  if (tabs.board || tabs.direct || !tabs.split || !tabs.at || tabs.open.length < 2) return null;
  const i = tabs.open.indexOf(tabs.at);
  return tabs.open[i + 1] ?? tabs.open[i - 1] ?? null;
}

/** 목록(레일의 차례)에서 지금 것의 앞 · 뒤 세션 (Alt ↑↓). 목록에 없으면 첫 것 */
export function stepIn(order: readonly string[], at: string | null, by: 1 | -1): string | null {
  if (order.length === 0) return null;
  const i = at ? order.indexOf(at) : -1;
  if (i < 0) return order[0] ?? null;
  return order[Math.min(order.length - 1, Math.max(0, i + by))] ?? null;
}
