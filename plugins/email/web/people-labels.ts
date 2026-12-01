// 메일 알림 › 사람 탭이 받는 모양과 화면 문구 (서버 people-all-views.ts의 toJSON과 같은 모양: 플러그인 화면은 서버 타입을 가져오지 못한다)

export type Line = {
  /** 구독자 줄 id (회원 알림만 켠 회원은 null) */
  id: string | null;
  memberId: string | null;
  type: 'app' | 'list' | 'account' | 'notify';
  /** app:<id> · list:<id> · account */
  target: string;
  targetName: string | null;
  /** 회원 · 가입자의 줄: 끄기만 */
  member: boolean;
  confirmed: boolean;
  posts: boolean;
  news: boolean;
  notify: boolean;
  asked: string[];
  sentAt: string | null;
  receiving: boolean;
};
export type Person = {
  key: string;
  kind: 'subscriber' | 'member';
  name: string | null;
  address: string | null;
  state: 'active' | 'pending' | 'off';
  waiting: boolean;
  moving: { to: string; sentAt: string | null } | null;
  lines: Line[];
  createdAt: string;
  lastMailAt: string | null;
};
export type PeoplePage = {
  people: Person[];
  total: number;
  page: number;
  pages: number;
  counts: { all: number; subscriber: number; member: number; pending: number; off: number };
};
export type Filter = { kind: string; target: string; state: string; q: string };
/** 받는 곳 고르기 (앱은 코어의 /api/apps, 목록은 lists) */
export type Target = { key: string; kind: 'app' | 'list'; id: string; name: string };

export const STATE: Record<Person['state'], string> = {
  active: '받는 중',
  pending: '확인 기다림',
  off: '해지',
};

/** 지금으로부터 얼마 전 (분 · 시간 · 날) */
export function ago(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (minutes < 1) return '방금';
  if (minutes < 60) return `${minutes}분 전`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}시간 전`;
  return `${Math.round(hours / 24)}일 전`;
}

/** 받는 곳의 이름 (목록은 "목록 · 이름") */
export function placeOf(l: Line): string {
  if (l.type === 'account') return '가입자 소식';
  const name = l.targetName ?? (l.type === 'list' ? '목록' : '앱');
  return l.type === 'list' ? `목록 · ${name}` : name;
}

/** 목록 줄의 칩들: 받는 것마다 하나, 확인 기다림 · 해지는 모양을 달리 */
export function chipsOf(l: Line): { text: string; look: 'on' | 'wait' | 'off' }[] {
  const place = placeOf(l);
  if (!l.confirmed) return [{ text: `${place} · 확인 기다림`, look: 'wait' }];
  if (l.type === 'list' || l.type === 'account') return [{ text: place, look: 'on' }];
  if (l.type === 'notify') return [{ text: `${place} · 회원 알림`, look: 'on' }];
  const chips: { text: string; look: 'on' | 'wait' | 'off' }[] = [];
  if (l.posts) chips.push({ text: `${place} · 새 글`, look: 'on' });
  if (l.news) chips.push({ text: `${place} · 앱 소식`, look: 'on' });
  if (l.notify) chips.push({ text: `${place} · 회원 알림`, look: 'on' });
  for (const a of l.asked)
    chips.push({
      text: `${place} · ${a === 'posts' ? '새 글' : '앱 소식'} 확인 기다림`,
      look: 'wait',
    });
  if (chips.length === 0) chips.push({ text: `${place} · 받는 것 없음`, look: 'off' });
  return chips;
}

/** 확인 메일을 기다리는 줄의 한 줄 (보낸 때가 없으면 곧 보낸다) */
export function waitingText(l: Line, now = Date.now()): string {
  return l.sentAt ? `확인 기다림 · ${ago(l.sentAt, now)} 보냄` : '확인 기다림 · 곧 보냄';
}

/** 그 사람이 아직 받지 않는 받는 곳 (구독 더하기에 고를 것) */
export function addable(p: Person, targets: readonly Target[]): Target[] {
  const has = new Set(p.lines.map((l) => l.target));
  return targets.filter((t) => !has.has(t.key));
}

/** 거르기 → 쿼리 (빈 칸은 빼고) */
export function queryOf(filter: Filter, page: number): string {
  const q = new URLSearchParams({ page: String(page) });
  for (const [k, v] of Object.entries(filter)) if (v) q.set(k, v.trim());
  return q.toString();
}
