import {
  type Actor,
  NotFound,
  Operation,
  Read,
  type RequestFields,
  type Work,
} from '../../../apps/server/src/plugin-api';
import {
  type AllFilter,
  countPeople,
  groupPeople,
  type LineRow,
  PeopleAllView,
  type Person,
} from './people-all-views';
import { subscribers } from './schema';
import type { SubscriberRow } from './tables';

// 메일 알림 › 사람 탭의 읽기 (2026-12-01, docs/이메일.md "사람 탭"): 모든 앱 · 목록 · 가입자 소식의 받는 사람을 사람마다 한 줄로.
//   거르기(종류 · 받는 곳 · 상태 · 찾기)는 서버가 하고 50명씩 나눈다. 주소 · 이름은 관리자(콘솔)에게만 (원칙 8)

/** 읽는 줄 수의 상한 (사람으로 모으기 전) */
const LINES_MAX = 20000;
const PAGE_SIZE = 50;

/** 공간의 받는 곳 줄 모두. 방문자 구독 줄은 공간 없이 들어오므로 함께 읽는다 */
export async function linesOf(work: Work, space: string): Promise<LineRow[]> {
  return work.sql<LineRow[]>`
    SELECT p.id AS row_id,
           CASE WHEN p.list_id IS NOT NULL THEN 'list'
                WHEN p.account_id IS NOT NULL THEN 'account' ELSE 'app' END AS type,
           coalesce(p.list_id, p.app_id) AS target_id, p.app_name AS target_name,
           p.address, p.member_id, p.account_id, p.person_name, p.status, p.gets_posts, p.gets_news,
           (n.member_id IS NOT NULL) AS notify, p.asked,
           CASE WHEN p.status = 'pending' THEN p.confirm_sent_at ELSE p.ask_sent_at END AS sent_at,
           p.move_to, p.move_sent_at, p.created_at,
           (SELECT max(d.sent_at) FROM email.deliveries d
            WHERE d.subscriber_id = p.id AND d.status = 'sent') AS last_at
    FROM email.subscribers p
    LEFT JOIN email.notify_members n ON n.member_id = p.member_id AND n.app_id = p.app_id
    WHERE p.space_id = ${space} OR p.space_id IS NULL
    UNION ALL
    SELECT NULL, 'notify', n.app_id, NULL, NULL, n.member_id, NULL, NULL, 'active', false, false,
           true, '{}'::text[], NULL, NULL, NULL, n.created_at,
           (SELECT max(x.sent_at) FROM email.notify_notes x
            WHERE x.member_id = n.member_id AND x.status = 'sent')
    FROM email.notify_members n
    WHERE n.space_id = ${space}
      AND NOT EXISTS (SELECT 1 FROM email.subscribers p WHERE p.member_id = n.member_id)
    ORDER BY created_at DESC
    LIMIT ${LINES_MAX}`;
}

/** 사람마다 모은 받는 사람 (회원 닉네임 · 회원 알림 줄의 앱 이름은 코어에 묻는다) */
export async function peopleAll(work: Work, space: string): Promise<Person[]> {
  const lines = await linesOf(work, space);
  const members = [...new Set(lines.flatMap((l) => (l.member_id ? [l.member_id] : [])))];
  const apps = [
    ...new Set(lines.flatMap((l) => (l.type === 'notify' && l.target_id ? [l.target_id] : []))),
  ];
  const names = members.length > 0 ? await work.lookup('member-name', members) : new Map();
  const appNames = apps.length > 0 ? await work.lookup('app', apps) : new Map();
  return groupPeople(lines, names, appNames);
}

/** 공간의 구독자 줄 하나 (방문자 줄은 공간이 비어 있다). 없으면 404 */
export async function rowOf(work: Work, space: string, id: string): Promise<SubscriberRow> {
  const row = await work.row(subscribers, { id });
  if (!row || (row.space_id !== null && row.space_id !== space))
    throw new NotFound('없는 받는 사람이에요');
  return row;
}

function oneOf<T extends string>(f: RequestFields, name: string, values: readonly T[]): T | null {
  const value = f.optionalText(name, 20);
  if (value === null) return null;
  if ((values as readonly string[]).includes(value)) return value as T;
  f.reject(name, `${values.join(' · ')} 가운데 하나예요`);
  return null;
}

type AllInput = AllFilter & { page: number };

/** GET /api/p/email/people?kind&target&state&q&page (관리자): 사람 탭 한 쪽 (50명) */
export class PeopleAllRead extends Read<AllInput> {
  readonly name = 'peopleAll';
  readonly allow = Operation.OWNER;

  input(raw: unknown): AllInput {
    return this.fields(raw, (f) => {
      const page = Number(f.optionalText('page', 6) ?? '1');
      if (!Number.isInteger(page) || page < 1) f.reject('page', '1 이상의 정수예요');
      const target = f.optionalText('target', 60);
      if (target && !/^(account|(app|list):[0-9a-f-]{36})$/.test(target))
        f.reject('target', 'app:<id> · list:<id> · account 가운데 하나예요');
      return {
        kind: oneOf(f, 'kind', ['subscriber', 'member'] as const),
        target: target || null,
        state: oneOf(f, 'state', ['active', 'pending', 'off'] as const),
        q: f.optionalText('q', 100)?.trim().toLowerCase() || null,
        page: Number.isInteger(page) && page > 0 ? page : 1,
      };
    });
  }

  async run(work: Work, actor: Actor, input: AllInput): Promise<PeopleAllView> {
    const all = await peopleAll(work, actor.requireSpace());
    const found = all.filter((p) => p.matches(input));
    const pages = Math.max(1, Math.ceil(found.length / PAGE_SIZE));
    const page = Math.min(input.page, pages);
    return new PeopleAllView(
      found.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
      found.length,
      page,
      pages,
      countPeople(all),
    );
  }
}
