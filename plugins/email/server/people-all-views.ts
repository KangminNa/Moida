import type { SubscriberAsked, SubscriberStatus } from './tables';

// 메일 알림 › 사람 탭 (2026-12-01, docs/이메일.md "사람 탭"): 모든 앱 · 받는 사람 목록 · 가입자 소식의 줄을 사람(주소)마다 모은다.
//   줄 하나 = 받는 곳 하나: app(앱의 구독 · 회원의 앱 소식 줄) · list(받는 사람 목록) · account(가입자 소식) · notify(회원 알림만 켠 회원)
//   사람의 열쇠: 주소가 있으면 주소, 회원 알림만 켠 회원은 회원 id (주소는 코어가 보낼 때만 준다, 원칙 8)

/** 사람 탭이 읽는 받는 곳 한 줄 (people-all.ts의 SQL 한 줄) */
export type LineRow = {
  row_id: string | null;
  type: 'app' | 'list' | 'account' | 'notify';
  target_id: string | null;
  target_name: string | null;
  address: string | null;
  member_id: string | null;
  account_id: string | null;
  person_name: string | null;
  status: SubscriberStatus;
  gets_posts: boolean;
  gets_news: boolean;
  notify: boolean;
  asked: readonly SubscriberAsked[];
  sent_at: Date | null;
  move_to: string | null;
  move_sent_at: Date | null;
  created_at: Date;
  last_at: Date | null;
};

/** 사람 탭의 거르기 */
export type AllFilter = {
  kind: 'subscriber' | 'member' | null;
  /** app:<id> · list:<id> · account */
  target: string | null;
  state: 'active' | 'pending' | 'off' | null;
  q: string | null;
};

/** 이 줄로 메일을 받고 있나 */
export function receiving(l: LineRow): boolean {
  if (l.status !== 'active') return false;
  return l.type !== 'app' || l.gets_posts || l.gets_news || l.notify;
}

/** 본인의 확인을 기다리나 (구독 확인 · 켜기 확인) */
export function waiting(l: LineRow): boolean {
  return l.status === 'pending' || l.asked.length > 0;
}

/** 줄의 받는 곳 열쇠 (거르기 target과 같은 모양) */
export function targetOf(l: LineRow): string {
  if (l.type === 'account') return 'account';
  return `${l.type === 'list' ? 'list' : 'app'}:${l.target_id ?? ''}`;
}

/** 한 사람: 같은 주소(없으면 같은 회원)의 줄들 */
export class Person {
  constructor(
    readonly key: string,
    readonly lines: readonly LineRow[],
    readonly name: string | null,
  ) {}

  get address(): string | null {
    return this.lines.find((l) => l.address)?.address ?? null;
  }

  get member(): boolean {
    return this.lines.some((l) => l.member_id !== null || l.account_id !== null);
  }

  /** 주소 바꾸기를 기다리는 새 주소 */
  get moving(): { to: string; sentAt: Date | null } | null {
    const l = this.lines.find((x) => x.move_to);
    return l?.move_to ? { to: l.move_to, sentAt: l.move_sent_at } : null;
  }

  get waiting(): boolean {
    return this.moving !== null || this.lines.some(waiting);
  }

  /** active: 하나라도 받는다 · pending: 받는 것 없이 확인만 기다린다 · off: 아무것도 받지 않는다 */
  get state(): 'active' | 'pending' | 'off' {
    if (this.lines.some(receiving)) return 'active';
    return this.waiting ? 'pending' : 'off';
  }

  get lastAt(): Date | null {
    const times = this.lines.flatMap((l) => (l.last_at ? [l.last_at.getTime()] : []));
    return times.length > 0 ? new Date(Math.max(...times)) : null;
  }

  get createdAt(): Date {
    return new Date(Math.min(...this.lines.map((l) => l.created_at.getTime())));
  }

  matches(f: AllFilter): boolean {
    if (f.kind && (f.kind === 'member') !== this.member) return false;
    if (f.target && !this.lines.some((l) => targetOf(l) === f.target)) return false;
    if (f.state === 'active' && this.state !== 'active') return false;
    if (f.state === 'pending' && !this.waiting) return false;
    if (f.state === 'off' && this.state !== 'off') return false;
    if (f.q) {
      const text = `${this.address ?? ''} ${this.name ?? ''} ${this.moving?.to ?? ''}`;
      if (!text.toLowerCase().includes(f.q)) return false;
    }
    return true;
  }
}

/** 줄들을 사람마다 모은다 (최근에 들어온 사람부터). names: 회원 id → 닉네임, apps: 앱 id → 이름 (회원 알림 줄) */
export function groupPeople(
  lines: readonly LineRow[],
  names: ReadonlyMap<string, string>,
  apps: ReadonlyMap<string, string>,
): Person[] {
  const groups = new Map<string, LineRow[]>();
  for (const l of lines) {
    const line =
      l.type === 'notify' ? { ...l, target_name: apps.get(l.target_id ?? '') ?? null } : l;
    const key = l.address ? `a:${l.address}` : `m:${l.member_id ?? l.row_id ?? ''}`;
    const group = groups.get(key) ?? [];
    group.push(line);
    groups.set(key, group);
  }
  const people = [...groups].map(([key, group]) => {
    const member = group.find((l) => l.member_id && names.has(l.member_id))?.member_id;
    const name =
      (member ? names.get(member) : null) ?? group.find((l) => l.person_name)?.person_name;
    return new Person(key, group, name ?? null);
  });
  return people.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

/** 거르기 전 수 (구독자 · 회원은 겹칠 수 있다: 회원이 구독자로도 받으면 회원으로 센다) */
export function countPeople(people: readonly Person[]) {
  const counts = { all: people.length, subscriber: 0, member: 0, pending: 0, off: 0 };
  for (const p of people) {
    if (p.member) counts.member += 1;
    else counts.subscriber += 1;
    if (p.waiting) counts.pending += 1;
    if (p.state === 'off') counts.off += 1;
  }
  return counts;
}

/** 사람 한 명 (관리자, 메일 알림 › 사람 탭). 주소는 관리자에게만 (원칙 8) */
export class PersonAllView {
  constructor(private readonly p: Person) {}

  toJSON() {
    const p = this.p;
    const moving = p.moving;
    return {
      key: p.key,
      kind: p.member ? 'member' : 'subscriber',
      name: p.name,
      address: p.address,
      state: p.state,
      waiting: p.waiting,
      moving: moving ? { to: moving.to, sentAt: moving.sentAt?.toISOString() ?? null } : null,
      lines: p.lines.map((l) => ({
        /** 구독자 줄 id (회원 알림만 켠 회원은 null) */
        id: l.row_id,
        memberId: l.member_id,
        type: l.type,
        target: targetOf(l),
        targetName: l.target_name,
        /** 회원 · 가입자의 줄: 관리자는 끄기만 */
        member: l.member_id !== null || l.account_id !== null,
        confirmed: l.status === 'active',
        posts: l.gets_posts,
        news: l.gets_news,
        notify: l.notify,
        asked: [...l.asked],
        /** 확인 메일을 보낸 때 (구독 확인 · 켜기 확인) */
        sentAt: l.sent_at?.toISOString() ?? null,
        receiving: receiving(l),
      })),
      createdAt: p.createdAt.toISOString(),
      lastMailAt: p.lastAt?.toISOString() ?? null,
    };
  }
}

/** 사람 탭 한 쪽 */
export class PeopleAllView {
  constructor(
    private readonly people: readonly Person[],
    private readonly total: number,
    private readonly page: number,
    private readonly pages: number,
    private readonly counts: ReturnType<typeof countPeople>,
  ) {}

  toJSON() {
    return {
      people: this.people.map((p) => new PersonAllView(p).toJSON()),
      total: this.total,
      page: this.page,
      pages: this.pages,
      counts: { ...this.counts },
    };
  }
}
