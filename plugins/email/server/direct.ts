import {
  type Actor,
  Command,
  Operation,
  type RequestFields,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import {
  DIRECT_DAILY,
  directToday,
  matches,
  type PeopleFilter,
  peopleOf,
  readFilter,
} from './people';
import { DirectCountView, DirectSentView, type PersonRow, personId, stateOf } from './people-views';
import { sends } from './schema';

// 구독자 탭의 메일 보내기 (2026-12-01, 원칙 7: 관리자가 [보내기]를 누른 것이 승인이다).
//   받는 사람: 한 명 · 고른 여러 명(ids) · 거른 결과 전체(filter). 그 가운데 구독 중(받는 것이 하나라도 켜짐)이고
//     이 표에 주소가 있는 사람만 (해지 · 확인 대기 · 회원 알림만 켠 회원은 빠진다). 같은 주소는 한 번
//   한도: 앱마다 하루 DIRECT_DAILY통 (앱 소식의 하루 한도와 따로). 메일마다 그만 받기 · 받는 것 바꾸기 링크.
//   보낸 기록은 사람마다 deliveries에 (구독자 탭의 "받은 메일")

const SUBJECT_MAX = 150;
const BODY_MAX = 20000;
const IDS_MAX = 500;

type Selection = { ids: readonly string[] | null; filter: PeopleFilter };

const NO_FILTER: PeopleFilter = { kind: null, state: null, gets: null, q: null };

function hasFilter(raw: unknown): boolean {
  const v = (raw as Record<string, unknown> | null)?.filter;
  return typeof v === 'object' && v !== null;
}

/** 고른 사람(ids)이나 거른 조건(filter) 가운데 하나 */
function readSelection(f: RequestFields, raw: unknown): Selection {
  const ids = f.optionalTextList('ids', IDS_MAX, 36);
  if (ids === null && !hasFilter(raw)) f.reject('ids', 'ids나 filter 가운데 하나를 보내요');
  if (ids?.length === 0) f.reject('ids', '한 명 이상 골라요');
  const filter = hasFilter(raw) ? readFilter(f.nested('filter')) : NO_FILTER;
  return { ids: ids ? ids.map((i) => i.toLowerCase()) : null, filter };
}

/** 고른 사람들과 그 가운데 받을 사람 (주소가 있고 구독 중) */
async function pick(
  work: Work,
  appId: string,
  s: Selection,
): Promise<{ picked: PersonRow[]; receivers: PersonRow[] }> {
  const all = await peopleOf(work, appId);
  const wanted = s.ids ? new Set(s.ids) : null;
  const picked = all.filter((p) => (wanted ? wanted.has(personId(p)) : matches(p, s.filter)));
  const seen = new Set<string>();
  const receivers = picked.filter((p) => {
    if (!p.row_id || !p.address || stateOf(p) !== 'active') return false;
    if (!(p.gets_posts || p.gets_news) || seen.has(p.address)) return false;
    seen.add(p.address);
    return true;
  });
  return { picked, receivers };
}

type CountInput = Selection & { app: string };

/** POST /api/p/email/apps/:app/direct/count { ids? | filter? } (관리자): 보내기 전 "N명에게 보냅니다" */
export class DirectCount extends Command<CountInput> {
  readonly name = 'directCount';
  readonly allow = Operation.OWNER;

  input(raw: unknown): CountInput {
    return this.fields(raw, (f) => ({ ...readSelection(f, raw), app: f.uuid('app') }));
  }

  async run(work: Work, actor: Actor, input: CountInput): Promise<DirectCountView> {
    actor.requireSpace();
    const { picked, receivers } = await pick(work, input.app, input);
    return new DirectCountView(picked.length, receivers.length);
  }
}

type PostLink = { id: string; title: string };
type SendInput = CountInput & {
  requestId: string;
  subject: string;
  body: string;
  posts: readonly PostLink[];
};

/** 고른 앱의 공개 글을 본문 끝에 링크로 (공개되지 않은 글은 빼고, 주소는 새 글 소식과 같은 규칙) */
async function withPosts(
  work: Work,
  site: string | null,
  appId: string,
  body: string,
  posts: readonly PostLink[],
): Promise<string> {
  if (posts.length === 0 || !site) return body;
  const [slugs, urls] = await Promise.all([
    work.lookup(
      'post-public',
      posts.map((p) => p.id),
    ),
    work.lookup('app-url', [appId]),
  ]);
  const url = urls.get(appId);
  if (!url) return body;
  const base = url.startsWith('https://') ? url : `${site}${url}/`;
  const lines = posts.flatMap((p) => {
    const slug = slugs.get(p.id);
    const title = p.title.replace(/[[\]]/g, '').trim() || '글';
    return slug ? [`- [${title}](${base}posts/${encodeURIComponent(slug)})`] : [];
  });
  return lines.length > 0 ? `${body}\n\n${lines.join('\n')}` : body;
}

/**
 * POST /api/p/email/apps/:app/direct { request_id, subject, body, posts?, ids? | filter? } (관리자): 바로 보내기.
 * posts: [{ id, title }] 그 앱의 공개 글을 본문 끝에 링크로 붙인다.
 * 받는 사람마다 한 줄을 대기열에 올리고 에이전트가 보낸다. 같은 request_id면 그 메일 그대로
 */
export class DirectSend extends Command<SendInput> {
  readonly name = 'directSend';
  readonly allow = Operation.OWNER;
  private static readonly POSTS_MAX = 10;

  /** site: 이 Moida의 바깥 주소 (앱 도메인이 없는 앱의 글 링크 앞부분) */
  constructor(private readonly site: string | null) {
    super();
  }

  input(raw: unknown): SendInput {
    return this.fields(raw, (f) => {
      return {
        ...readSelection(f, raw),
        app: f.uuid('app'),
        requestId: f.text('request_id', 100),
        subject: f.text('subject', SUBJECT_MAX).replace(/\s+/g, ' ').trim(),
        body: f.text('body', BODY_MAX).trim(),
        posts: (raw as { posts?: unknown } | null)?.posts
          ? f.nestedList('posts', DirectSend.POSTS_MAX).map((p) => ({
              id: p.uuid('id'),
              title: p.text('title', 300),
            }))
          : [],
      };
    });
  }

  async run(work: Work, actor: Actor, input: SendInput): Promise<DirectSentView> {
    const space = actor.requireSpace();
    const requestId = `direct:${input.app}:${input.requestId}`;
    const before = await work.row(sends, { space_id: space, request_id: requestId });
    if (before) return new DirectSentView(before.id, before.total);
    if (!input.subject || !input.body) throw new RuleViolation('제목과 본문을 모두 적어요');
    const name = (await work.lookup('app', [input.app])).get(input.app);
    if (!name) throw new RuleViolation('공개된 앱만 메일을 보내요');
    if ((await directToday(work, input.app)) >= DIRECT_DAILY)
      throw new RuleViolation(`오늘 이 앱에서 직접 보낼 수 있는 ${DIRECT_DAILY}통을 다 썼어요`);
    const { receivers } = await pick(work, input.app, input);
    if (receivers.length === 0)
      throw new RuleViolation('받을 사람이 없어요 (구독 중인 사람에게만 보내요)');
    const now = new Date();
    await work.insertRows(sends, {
      space_id: space,
      kind: 'direct',
      app_id: input.app,
      app_name: name.slice(0, 100),
      title: input.subject,
      body: await withPosts(work, this.site, input.app, input.body, input.posts),
      request_id: requestId,
      status: 'sending',
      total: receivers.length,
      started_at: now,
    });
    const made = await work.row(sends, { space_id: space, request_id: requestId });
    if (!made) throw new Error('메일을 남기지 못했어요');
    const ids = receivers.map((p) => p.row_id ?? '');
    await work.sql`
      INSERT INTO email.deliveries (send_id, subscriber_id, status)
      SELECT ${made.id}::uuid, id, 'queued' FROM unnest(${ids}::uuid[]) AS id
      ON CONFLICT DO NOTHING`;
    return new DirectSentView(made.id, receivers.length);
  }
}
