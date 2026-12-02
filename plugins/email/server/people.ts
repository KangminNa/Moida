import {
  type Actor,
  NotFound,
  Operation,
  Read,
  type RequestFields,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { appSettings } from './app-mail';
import {
  type MailHistoryRow,
  MailHistoryView,
  PeopleView,
  type PersonRow,
  personId,
  stateOf,
} from './people-views';

// 앱 관리 › 구독자 탭 (2026-12-01, docs/이메일.md "구독자 탭"): 그 앱의 받는 사람(방문자 구독자 + 회원)을 한 목록으로.
//   방문자 구독자: subscribers의 앱 줄 (member_id 없음). 회원: 앱 소식을 켠 회원의 줄(member_id) + 회원 알림만 켠 회원(notify_members).
//   받는 것은 새 글 소식(gets_posts) · 앱 소식(gets_news) · 회원 알림(notify_members). 아무것도 받지 않는 회원은 회원 탭에서 본다.
//   주소 · 이름은 관리자(콘솔)에게만. 에이전트는 mail_audience로 수만 본다

/** 한 앱에서 읽는 받는 사람 수의 상한 (쪽은 서버가 거른 뒤에 자른다) */
const PEOPLE_MAX = 5000;
const PAGE_SIZE = 50;
/** 관리자 직접 보내기: 앱마다 하루 몇 통까지 (앱 소식의 하루 한도와 따로) */
export const DIRECT_DAILY = 5;

const KINDS = ['subscriber', 'member'] as const;
const STATES = ['active', 'pending', 'off'] as const;
const GETS = ['posts', 'news', 'notify'] as const;

/** 구독자 탭의 거르기 (종류 · 상태 · 받는 것 · 주소 · 이름 찾기) */
export type PeopleFilter = {
  kind: (typeof KINDS)[number] | null;
  state: (typeof STATES)[number] | null;
  gets: (typeof GETS)[number] | null;
  q: string | null;
};

function oneOf<T extends string>(f: RequestFields, name: string, values: readonly T[]): T | null {
  const value = f.optionalText(name, 20);
  if (value === null) return null;
  if (!(values as readonly string[]).includes(value)) {
    f.reject(name, `${values.join(' · ')} 가운데 하나예요`);
    return null;
  }
  return value as T;
}

export function readFilter(f: RequestFields): PeopleFilter {
  return {
    kind: oneOf(f, 'kind', KINDS),
    state: oneOf(f, 'state', STATES),
    gets: oneOf(f, 'gets', GETS),
    q: f.optionalText('q', 100)?.trim().toLowerCase() || null,
  };
}

/** 그 앱의 받는 사람 모두 (최근에 들어온 사람부터). 회원 이름은 코어에 묻는다 */
export async function peopleOf(work: Work, appId: string): Promise<PersonRow[]> {
  const rows = await work.sql<PersonRow[]>`
    SELECT p.id AS row_id, p.member_id, p.address, p.status, p.gets_posts, p.gets_news, p.asked,
           (n.member_id IS NOT NULL) AS notify, p.created_at, NULL::text AS name,
           GREATEST(
             (SELECT max(d.sent_at) FROM email.deliveries d WHERE d.subscriber_id = p.id AND d.status = 'sent'),
             (SELECT max(x.sent_at) FROM email.notify_notes x
              WHERE p.member_id IS NOT NULL AND x.member_id = p.member_id AND x.status = 'sent')) AS last_at
    FROM email.subscribers p
    LEFT JOIN email.notify_members n ON n.member_id = p.member_id AND n.app_id = p.app_id
    WHERE p.app_id = ${appId} AND p.list_id IS NULL AND p.account_id IS NULL
    UNION ALL
    SELECT NULL, n.member_id, NULL, 'active', false, false, '{}'::text[], true, n.created_at, NULL,
           (SELECT max(x.sent_at) FROM email.notify_notes x WHERE x.member_id = n.member_id AND x.status = 'sent')
    FROM email.notify_members n
    WHERE n.app_id = ${appId}
      AND NOT EXISTS (SELECT 1 FROM email.subscribers p WHERE p.member_id = n.member_id)
    ORDER BY created_at DESC
    LIMIT ${PEOPLE_MAX}`;
  const members = rows.flatMap((r) => (r.member_id ? [r.member_id] : []));
  const names = members.length > 0 ? await work.lookup('member-name', members) : new Map();
  return rows.map((r) => ({ ...r, name: r.member_id ? (names.get(r.member_id) ?? null) : null }));
}

export function matches(p: PersonRow, f: PeopleFilter): boolean {
  if (f.kind && (f.kind === 'member') !== (p.member_id !== null)) return false;
  if (f.state && stateOf(p) !== f.state) return false;
  if (f.gets === 'posts' && !p.gets_posts) return false;
  if (f.gets === 'news' && !p.gets_news) return false;
  if (f.gets === 'notify' && !p.notify) return false;
  if (f.q && !`${p.address ?? ''} ${p.name ?? ''}`.toLowerCase().includes(f.q)) return false;
  return true;
}

/** 오늘(앱의 시간대) 관리자가 이 앱에서 직접 보낸 메일 수 */
export async function directToday(work: Work, appId: string): Promise<number> {
  const zone = (await appSettings(work, appId)).time_zone;
  const [row] = await work.sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM email.sends
    WHERE kind = 'direct' AND app_id = ${appId}
      AND created_at >= date_trunc('day', now() AT TIME ZONE ${zone}) AT TIME ZONE ${zone}`;
  return row?.n ?? 0;
}

type PeopleInput = PeopleFilter & { app: string; page: number };

/** GET /api/p/email/apps/:app/people?kind&state&gets&q&page (관리자): 구독자 탭 한 쪽 (50명) */
export class PeopleRead extends Read<PeopleInput> {
  readonly name = 'people';
  readonly allow = Operation.OWNER;

  input(raw: unknown): PeopleInput {
    return this.fields(raw, (f) => {
      const page = Number(f.optionalText('page', 6) ?? '1');
      if (!Number.isInteger(page) || page < 1) f.reject('page', '1 이상의 정수예요');
      return { ...readFilter(f), app: f.uuid('app'), page: Number.isInteger(page) ? page : 1 };
    });
  }

  async run(work: Work, actor: Actor, input: PeopleInput): Promise<PeopleView> {
    actor.requireSpace();
    const all = await peopleOf(work, input.app);
    const found = all.filter((p) => matches(p, input));
    const pages = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
    const page = Math.min(input.page, pages);
    const counts = { all: all.length, active: 0, pending: 0, off: 0 };
    for (const p of all) counts[stateOf(p)] += 1;
    return new PeopleView(
      found.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
      found.length,
      page,
      pages,
      counts,
      { max: DIRECT_DAILY, today: await directToday(work, input.app) },
    );
  }
}

/** 열쇠(회원 id 또는 구독자 줄 id)로 그 앱의 받는 사람 한 명. 없으면 404 */
export async function personOf(work: Work, appId: string, id: string): Promise<PersonRow> {
  const found = (await peopleOf(work, appId)).find((p) => personId(p) === id);
  if (!found) throw new NotFound('이 앱의 받는 사람이 아니에요');
  return found;
}

type PersonInput = { app: string; id: string };

/** GET /api/p/email/apps/:app/people/:id/mails (관리자): 그 사람이 받은 메일 (최근 50통) */
export class PersonMails extends Read<PersonInput> {
  readonly name = 'personMails';
  readonly allow = Operation.OWNER;

  input(raw: unknown): PersonInput {
    return this.fields(raw, (f) => ({ app: f.uuid('app'), id: f.uuid('id') }));
  }

  async run(work: Work, actor: Actor, input: PersonInput): Promise<MailHistoryView> {
    actor.requireSpace();
    const p = await personOf(work, input.app, input.id);
    const rows = await work.sql<MailHistoryRow[]>`
      SELECT s.title, s.kind, d.status, coalesce(d.sent_at, d.claimed_at) AS at, s.created_at
      FROM email.deliveries d JOIN email.sends s ON s.id = d.send_id
      WHERE d.subscriber_id = ${p.row_id}::uuid
      UNION ALL
      SELECT x.subject, 'notify', x.status, coalesce(x.sent_at, x.claimed_at), x.created_at
      FROM email.notify_notes x
      WHERE x.member_id = ${p.member_id}::uuid AND x.app_id = ${input.app}
      ORDER BY created_at DESC LIMIT 50`;
    return new MailHistoryView(rows);
  }
}
