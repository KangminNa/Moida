import {
  Actor,
  Command,
  Conflict,
  NotFound,
  Operation,
  Read,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { type MailInput, readMail } from './app-news';
import { AppSendMadeView } from './app-views';
import {
  AgentListsView,
  type ListCounts,
  ListPersonView,
  ListSendView,
  ListsView,
  ListView,
} from './list-views';
import { MailMessage } from './mail-message';
import { deliveries, lists, sends, subscribers } from './schema';
import { newToken } from './subscriptions';
import type { ListRow } from './tables';
import { DoneView } from './views';

// 받는 사람 목록 (2026-12-01, 사용자 "좋다": 대화에서 "운영팀 목록에 매일 아침 보내줘"). 원칙 7 · 8 그대로:
//   관리자가 콘솔(일 › 메일 구독)에서 목록을 만들고 사람마다 이름 · 주소를 넣는다. 넣으면 확인 메일이 가고(claimMail의 list_confirm)
//   확인한 사람만 받는다. 해지는 방문자 구독과 같은 링크(줄을 지운다)
//   AI는 목록 이름과 확인된 사람 수만 본다(mail_lists). 초안(mail_list_draft)을 남기고 결재 email.app.send를 올리면, 관리자가
//   결과 카드에서 승인해야 나간다 (앱 소식 메일과 같은 결재 · 같은 발송 길: app-news.ts의 SendApprovedApp · app-mail.ts의 startApp)
//   주소로 보내는 길은 없다: 대화에 주소를 적어도 AI는 보내지 못하고 관리자에게 목록에 넣어 달라고 안내한다

/** 목록의 확인된 · 기다리는 사람 수와 오늘(UTC 날) 만든 메일 수 */
async function countsOf(work: Work, listId: string): Promise<ListCounts> {
  const [row] = await work.sql<ListCounts[]>`
    SELECT
      (SELECT count(*)::int FROM email.subscribers WHERE list_id = ${listId} AND status = 'active') AS confirmed,
      (SELECT count(*)::int FROM email.subscribers WHERE list_id = ${listId} AND status = 'pending') AS pending,
      (SELECT count(*)::int FROM email.sends WHERE kind = 'list' AND list_id = ${listId}
         AND status <> 'cancelled' AND created_at >= date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS today`;
  return row ?? { confirmed: 0, pending: 0, today: 0 };
}

/** 공간의 목록 하나 (없으면 NotFound) */
async function listOf(work: Work, space: string, id: string): Promise<ListRow> {
  const row = await work.row(lists, { id, space_id: space });
  if (!row) throw new NotFound('없는 목록이에요');
  return row;
}

/** 목록 이름 (공백 정리, 1~40자) */
function cleanName(raw: string): string {
  const name = raw.replace(/\s+/g, ' ').trim();
  if (!name) throw new RuleViolation('이름을 적어요');
  return name;
}

/** GET /api/p/email/lists: 목록마다 사람(주소 포함) · 수 · 최근 보낸 메일 (관리자만) */
export class ListsRead extends Read<Record<string, never>> {
  readonly name = 'lists';
  readonly allow = Operation.OWNER;

  input(): Record<string, never> {
    return {};
  }

  async run(work: Work, actor: Actor): Promise<ListsView> {
    const space = actor.requireSpace();
    const rows = await work.rows(lists, { space_id: space }, { order: ['name asc'] });
    const views: ListView[] = [];
    for (const row of rows) {
      const people = await work.rows(
        subscribers,
        { list_id: row.id },
        { order: ['created_at asc'] },
      );
      const recent = await work.rows(
        sends,
        { list_id: row.id, kind: 'list' },
        { order: ['created_at desc'], limit: 5 },
      );
      views.push(
        new ListView(
          row,
          await countsOf(work, row.id),
          people.map((p) => new ListPersonView(p)),
          recent.map((s) => new ListSendView(s)),
        ),
      );
    }
    return new ListsView(views);
  }
}

type ListInput = { name: string; dailyMax: number };

/** POST /api/p/email/lists { name, daily_max? }: 목록 만들기 (관리자만). 같은 이름은 409 */
export class ListCreate extends Command<ListInput> {
  readonly name = 'listCreate';
  readonly allow = Operation.OWNER;

  input(raw: unknown): ListInput {
    return this.fields(raw, (f) => ({
      name: f.text('name', 40),
      dailyMax: f.optionalInteger('daily_max', 1, 3) ?? 1,
    }));
  }

  async run(work: Work, actor: Actor, input: ListInput): Promise<DoneView> {
    const space = actor.requireSpace();
    const name = cleanName(input.name);
    if (await work.exists(lists, { space_id: space, name }))
      throw new Conflict('이미 있는 목록 이름이에요');
    await work.insertRows(lists, { space_id: space, name, daily_max: input.dailyMax });
    return new DoneView(true);
  }
}

type SaveInput = ListInput & { id: string };

/** POST /api/p/email/lists/:id { name, daily_max }: 목록 이름 · 하루 한도 (관리자만) */
export class ListSave extends Command<SaveInput> {
  readonly name = 'listSave';
  readonly allow = Operation.OWNER;

  input(raw: unknown): SaveInput {
    return this.fields(raw, (f) => ({
      id: f.uuid('id'),
      name: f.text('name', 40),
      dailyMax: f.integer('daily_max', 1, 3),
    }));
  }

  async run(work: Work, actor: Actor, input: SaveInput): Promise<DoneView> {
    const space = actor.requireSpace();
    const list = await listOf(work, space, input.id);
    const name = cleanName(input.name);
    if (name !== list.name && (await work.exists(lists, { space_id: space, name })))
      throw new Conflict('이미 있는 목록 이름이에요');
    await work.updateRows(
      lists,
      { name, daily_max: input.dailyMax, updated_at: new Date() },
      { id: list.id },
    );
    await work.updateRows(subscribers, { app_name: name }, { list_id: list.id });
    return new DoneView(true);
  }
}

type IdInput = { id: string };

/** POST /api/p/email/lists/:id/remove: 목록과 그 사람들을 지운다 (관리자만). 아직 보내지 않은 메일도 뺀다 */
export class ListRemove extends Command<IdInput> {
  readonly name = 'listRemove';
  readonly allow = Operation.OWNER;

  input(raw: unknown): IdInput {
    return this.fields(raw, (f) => ({ id: f.uuid('id') }));
  }

  async run(work: Work, actor: Actor, input: IdInput): Promise<DoneView> {
    const list = await listOf(work, actor.requireSpace(), input.id);
    await work.sql`
      DELETE FROM email.deliveries WHERE status = 'queued'
        AND subscriber_id IN (SELECT id FROM email.subscribers WHERE list_id = ${list.id})`;
    await work.sql`
      UPDATE email.sends SET status = 'cancelled', finished_at = now()
      WHERE list_id = ${list.id} AND status IN ('draft', 'ready', 'waiting', 'sending')`;
    await work.deleteRows(lists, { id: list.id });
    return new DoneView(true);
  }
}

type PersonInput = IdInput & { person: string; address: string };

/**
 * POST /api/p/email/lists/:id/people { name, address }: 사람 넣기 (관리자만). 확인 메일이 가고 확인해야 받는다.
 * 이미 확인한 주소면 이름만, 확인 전이면 하루가 지났을 때 확인 메일을 다시
 */
export class PersonAdd extends Command<PersonInput> {
  readonly name = 'personAdd';
  readonly allow = Operation.OWNER;
  private static readonly RESEND_MS = 24 * 60 * 60_000;

  input(raw: unknown): PersonInput {
    return this.fields(raw, (f) => ({
      id: f.uuid('id'),
      person: f.text('name', 40),
      address: f.text('address', 254).trim().toLowerCase(),
    }));
  }

  async run(work: Work, actor: Actor, input: PersonInput): Promise<DoneView> {
    const space = actor.requireSpace();
    const list = await listOf(work, space, input.id);
    const person = cleanName(input.person);
    if (!MailMessage.isAddress(input.address)) throw new RuleViolation('메일 주소 모양이 아니에요');
    const found = await work.row(subscribers, { list_id: list.id, address: input.address });
    if (!found) {
      await work.insertRows(subscribers, {
        space_id: space,
        list_id: list.id,
        app_name: list.name,
        person_name: person,
        address: input.address,
        status: 'pending',
        token: newToken(),
      });
      return new DoneView(true);
    }
    const stale = Date.now() - (found.confirm_sent_at?.getTime() ?? 0) > PersonAdd.RESEND_MS;
    await work.updateRows(
      subscribers,
      found.status === 'pending' && stale
        ? { person_name: person, token: newToken(), confirm_sent_at: null }
        : { person_name: person },
      { id: found.id },
    );
    return new DoneView(false);
  }
}

type PersonIdInput = IdInput & { personId: string };

/** POST /api/p/email/lists/:id/people/:person/remove: 사람 빼기 (관리자만). 아직 보내지 않은 메일도 뺀다 */
export class PersonRemove extends Command<PersonIdInput> {
  readonly name = 'personRemove';
  readonly allow = Operation.OWNER;

  input(raw: unknown): PersonIdInput {
    return this.fields(raw, (f) => ({ id: f.uuid('id'), personId: f.uuid('person') }));
  }

  async run(work: Work, actor: Actor, input: PersonIdInput): Promise<DoneView> {
    const list = await listOf(work, actor.requireSpace(), input.id);
    const found = await work.row(subscribers, { id: input.personId, list_id: list.id });
    if (!found) throw new NotFound('목록에 없는 사람이에요');
    await work.deleteRows(deliveries, { subscriber_id: found.id, status: 'queued' });
    await work.deleteRows(subscribers, { id: found.id });
    return new DoneView(true);
  }
}

/** mail_lists (작업 토큰): 받는 사람 목록의 이름 · 확인된 사람 수 · 하루 한도 · 오늘 만든 수. 주소 · 사람 이름은 주지 않는다 */
export class ListsTool extends Read<Record<string, never>> {
  readonly name = 'mailLists';
  readonly allow = Actor.AGENT;

  input(): Record<string, never> {
    return {};
  }

  async run(work: Work, actor: Actor): Promise<AgentListsView> {
    const rows = await work.rows(
      lists,
      { space_id: actor.requireSpace() },
      { order: ['name asc'] },
    );
    const out: (ListRow & ListCounts)[] = [];
    for (const row of rows) out.push({ ...row, ...(await countsOf(work, row.id)) });
    return new AgentListsView(out);
  }
}

/**
 * mail_list_draft (작업 토큰): 받는 사람 목록 하나에 보낼 메일 초안. 보내지 않는다: 답의 send_id로
 * request_approval(email.app.send)을 올리고 관리자가 승인해야 나간다. 확인된 사람이 없거나 오늘 한도를 넘으면 거절
 */
export class DraftListMail extends Command<MailInput & { list: string }> {
  readonly name = 'draftListMail';
  readonly allow = Actor.AGENT;

  input(raw: unknown): MailInput & { list: string } {
    return this.fields(raw, (f) => ({ ...readMail(f), list: f.text('list', 40) }));
  }

  async run(
    work: Work,
    actor: Actor,
    input: MailInput & { list: string },
  ): Promise<AppSendMadeView> {
    const space = actor.requireSpace();
    const requestId = `${actor.id ?? 'agent'}:${input.requestId}`;
    const list = await work.row(lists, { space_id: space, name: cleanName(input.list) });
    if (!list)
      throw new NotFound(
        '없는 목록이에요 (mail_lists로 이름을 보고, 없으면 관리자에게 콘솔에서 만들어 달라고 해요)',
      );
    const before = await work.row(sends, { space_id: space, request_id: requestId });
    const counts = await countsOf(work, list.id);
    const people = { subscribers: counts.confirmed, members: 0, total: counts.confirmed };
    if (before) return new AppSendMadeView(before, people);
    if (!input.subject || !input.body) throw new RuleViolation('제목과 본문을 모두 적어요');
    if (counts.confirmed === 0)
      throw new RuleViolation(
        '이 목록에 받기를 확인한 사람이 없어요 (관리자가 콘솔에서 넣고, 그 사람이 확인해야 해요)',
      );
    if (counts.today >= list.daily_max)
      throw new RuleViolation(`오늘 이 목록의 메일 한도(${list.daily_max}통)를 다 썼어요`);
    await work.insertRows(sends, {
      space_id: space,
      kind: 'list',
      list_id: list.id,
      app_name: list.name,
      title: input.subject,
      body: input.body,
      posts: [...input.posts],
      request_id: requestId,
      source: 'agent',
      status: 'draft',
    });
    const made = await work.row(sends, { space_id: space, request_id: requestId });
    if (!made) throw new Error('메일을 남기지 못했어요');
    return new AppSendMadeView(made, people);
  }
}
