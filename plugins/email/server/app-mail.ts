import { RuleViolation, type Work } from '../../../apps/server/src/plugin-api';
import type { AppMailSettings, Audience } from './app-views';
import { appMail, sends } from './schema';
import type { SendRow } from './tables';

// 앱 소식 메일의 공용 규칙 (2026-12-01, docs/이메일.md "앱 소식 메일", 원칙 7 그대로: 보낼 때마다 사람이 정한다).
//   받는 사람: 그 앱의 확인된 구독자(방문자 줄) + 그 앱 소식 받기를 켠 회원(member_id 줄). 같은 주소는 한 번만.
//     사람마다 받는 것(2026-12-01 구독자 탭): 앱 소식은 gets_news, 새 글 소식은 gets_posts가 켜진 줄만
//   설정(app_mail): 줄이 없으면 기본값 (하루 1통, 보내지 않는 시간대 없음, 보내는 이름은 앱 이름, 새 글 소식 따로 보내기 켬)
//   보내기 시작(startApp): 연결한 글이 모두 공개됐으면 받는 사람마다 한 줄을 대기열에, 아니면 기다림(waiting).
//     보내지 않는 시간대 안이면 send_after를 그 시간대가 끝나는 때로 (에이전트가 그때부터 잡는다)
//   기다림 깨우기(wakeWaiting): 에이전트가 잡을 때마다 글이 공개됐는지 보고, 24시간이 지나도 아니면 취소

/** 앱 소식 메일 보내기의 결재 동작 (대상 종류 email_send, 쓴 뒤 바뀌지 않아 대상 판은 늘 1) */
export const APP_ACTION = 'email.app.send';
/** 연결한 글이 공개되기를 기다리는 시간 */
const WAIT_HOURS = 24;

const APP_MAIL_DEFAULT: AppMailSettings = {
  daily_max: 1,
  quiet_from: null,
  quiet_to: null,
  time_zone: 'Asia/Seoul',
  sender_name: null,
  post_notices: true,
};

export async function appSettings(work: Work, appId: string): Promise<AppMailSettings> {
  return (await work.row(appMail, { app_id: appId })) ?? APP_MAIL_DEFAULT;
}

/** 그 앱의 받는 사람 수 (주소는 내보내지 않는다): 방문자 구독 · 회원 · 주소로 하나만 센 합계 */
export async function audienceOf(work: Work, appId: string): Promise<Audience> {
  const [row] = await work.sql<Audience[]>`
    SELECT count(*) FILTER (WHERE member_id IS NULL)::int AS subscribers,
           count(*) FILTER (WHERE member_id IS NOT NULL)::int AS members,
           count(DISTINCT address)::int AS total
    FROM email.subscribers WHERE app_id = ${appId} AND status = 'active' AND gets_news`;
  return row ?? { subscribers: 0, members: 0, total: 0 };
}

/** 오늘(앱의 시간대) 이 앱에 만든 소식 메일 수 (취소한 것은 세지 않는다) */
export async function madeToday(work: Work, appId: string, timeZone: string): Promise<number> {
  const [row] = await work.sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM email.sends
    WHERE kind = 'app' AND app_id = ${appId} AND status <> 'cancelled'
      AND created_at >= date_trunc('day', now() AT TIME ZONE ${timeZone}) AT TIME ZONE ${timeZone}`;
  return row?.n ?? 0;
}

/** 새 소식 하나를 만들기 전의 검사: 받는 사람이 있고 오늘 한도 안 */
export async function checkRoom(work: Work, appId: string): Promise<Audience> {
  const settings = await appSettings(work, appId);
  const people = await audienceOf(work, appId);
  if (people.total === 0)
    throw new RuleViolation(
      '이 앱의 소식을 받는 사람이 없어요 (방문자 구독 · 회원의 "이 앱 소식 받기")',
    );
  if ((await madeToday(work, appId, settings.time_zone)) >= settings.daily_max)
    throw new RuleViolation(
      `오늘 이 앱의 소식 메일 한도(${settings.daily_max}통)를 다 썼어요 (일 › 메일 구독에서 1~3통으로 바꿔요)`,
    );
  return people;
}

/** 보내지 않는 시간대 안이면 그 시간대가 끝나는 때, 아니면 null (앱의 시간대로) */
async function sendAfter(work: Work, s: AppMailSettings): Promise<Date | null> {
  if (s.quiet_from === null || s.quiet_to === null || s.quiet_from === s.quiet_to) return null;
  const [row] = await work.sql<{ at: Date | null }[]>`
    WITH local AS (SELECT now() AT TIME ZONE ${s.time_zone} AS t),
    h AS (SELECT t, extract(hour FROM t)::int AS hour FROM local)
    SELECT CASE
      WHEN (${s.quiet_from}::int < ${s.quiet_to}::int AND hour >= ${s.quiet_from}::int AND hour < ${s.quiet_to}::int)
        OR (${s.quiet_from}::int > ${s.quiet_to}::int AND (hour >= ${s.quiet_from}::int OR hour < ${s.quiet_to}::int))
      THEN (date_trunc('day', t) + make_interval(hours => ${s.quiet_to}::int)
            + CASE WHEN hour >= ${s.quiet_to}::int THEN interval '1 day' ELSE interval '0' END) AT TIME ZONE ${s.time_zone}
      END AS at
    FROM h`;
  return row?.at ?? null;
}

/** 연결한 글이 모두 공개됐는가 (없으면 그렇다) */
async function postsPublic(work: Work, posts: readonly string[]): Promise<boolean> {
  if (posts.length === 0) return true;
  const found = await work.lookup('post-public', posts);
  return posts.every((p) => found.has(p));
}

/** 받는 사람 목록의 확인된 사람마다 한 줄을 대기열에 (2026-12-01, lists.ts). 올린 수 */
async function queueList(work: Work, sendId: string, listId: string): Promise<number> {
  const queued = await work.sql<{ n: number }[]>`
    WITH added AS (
      INSERT INTO email.deliveries (send_id, subscriber_id, status)
      SELECT ${sendId}::uuid, p.id, 'queued' FROM email.subscribers p
      WHERE p.list_id = ${listId} AND p.status = 'active'
      ON CONFLICT DO NOTHING
      RETURNING 1)
    SELECT count(*)::int AS n FROM added`;
  return queued[0]?.n ?? 0;
}

/** 받는 것: 새 글 소식(posts) · 앱 소식(news). 사람마다 켜고 끈다 (구독자 탭 · 받는 것 바꾸기 화면) */
export type Gets = 'posts' | 'news';

/**
 * 그 앱의 받는 사람마다(주소마다 하나, 방문자 구독 줄을 먼저) 한 줄을 대기열에. 올린 수 (새 글 소식도 같은 길).
 * 그 받는 것을 끈 사람은 빼고 (2026-12-01 구독자 탭)
 */
export async function queueApp(
  work: Work,
  sendId: string,
  appId: string,
  gets: Gets,
): Promise<number> {
  const posts = gets === 'posts';
  const queued = await work.sql<{ n: number }[]>`
    WITH added AS (
      INSERT INTO email.deliveries (send_id, subscriber_id, status)
      SELECT DISTINCT ON (p.address) ${sendId}::uuid, p.id, 'queued' FROM email.subscribers p
      WHERE p.app_id = ${appId} AND p.status = 'active'
        AND CASE WHEN ${posts}::boolean THEN p.gets_posts ELSE p.gets_news END
      ORDER BY p.address, p.member_id NULLS FIRST
      ON CONFLICT DO NOTHING
      RETURNING 1)
    SELECT count(*)::int AS n FROM added`;
  return queued[0]?.n ?? 0;
}

/**
 * 보내기 시작 (관리자가 보내기를 누르거나 결재가 승인됐을 때, 기다리던 글이 공개됐을 때). 받는 사람 목록의 메일도 같은 길
 * 글이 아직이면 waiting, 아니면 받는 사람마다 한 줄(주소마다 하나)을 대기열에 올린다. 답은 지금 상태
 */
export async function startApp(work: Work, send: Readonly<SendRow>): Promise<SendRow['status']> {
  const now = new Date();
  if (!(await postsPublic(work, send.posts))) {
    if (send.status !== 'waiting')
      await work.updateRows(sends, { status: 'waiting', started_at: now }, { id: send.id });
    return 'waiting';
  }
  // 받는 사람 목록의 메일(kind list)은 앱 설정 · 시간대가 없다
  const list = send.kind === 'list';
  const after = list ? null : await sendAfter(work, await appSettings(work, send.app_id ?? ''));
  const total = list
    ? await queueList(work, send.id, send.list_id ?? '')
    : await queueApp(work, send.id, send.app_id ?? '', 'news');
  const status = total > 0 ? 'sending' : 'done';
  await work.updateRows(
    sends,
    {
      status,
      total,
      send_after: after,
      started_at: send.started_at ?? now,
      finished_at: total > 0 ? null : now,
    },
    { id: send.id },
  );
  return status;
}

/** 글이 공개되기를 기다리는 앱 소식: 공개됐으면 시작, 24시간이 지났으면 취소 (에이전트가 잡을 때마다) */
export async function wakeWaiting(work: Work): Promise<void> {
  const waiting = await work.sql<SendRow[]>`
    SELECT * FROM email.sends WHERE kind IN ('app', 'list') AND status = 'waiting'
    ORDER BY started_at LIMIT 20 FOR UPDATE SKIP LOCKED`;
  for (const send of waiting) {
    if (await postsPublic(work, send.posts)) {
      await startApp(work, send);
      continue;
    }
    const since = (send.started_at ?? send.created_at).getTime();
    if (Date.now() - since < WAIT_HOURS * 3600_000) continue;
    await work.updateRows(sends, { status: 'cancelled', finished_at: new Date() }, { id: send.id });
  }
}
