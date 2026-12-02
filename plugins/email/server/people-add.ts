import {
  type Actor,
  Command,
  Conflict,
  NotFound,
  Operation,
  type RequestFields,
  type RowOf,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { MailMessage } from './mail-message';
import { dropRow, notifyOff } from './people-admin';
import { lists, subscribers } from './schema';
import { newToken } from './subscriptions';
import type { SubscriberRow } from './tables';
import { DoneView } from './views';

// 메일 알림 › 사람 탭의 사람 단위 동작 (2026-12-01, docs/이메일.md "사람 탭", 원칙 7 · 8 그대로):
//   더하기: 주소 + 앱 · 목록마다 받을 것 → 확인 메일(두 번 확인). 눌러야 받는다. 관리자가 누른 것이 확인 메일을 보내는 승인이다
//   주소 바꾸기: 새 주소로 확인 메일, 누를 때까지 지금 주소로 받는다 (people-move.ts)
//   사람 지우기: 그 주소의 모든 받는 곳을 끊는다 (회원 · 가입자 줄은 코어가 동의도 끈다)

/** 주소 칸: 소문자로, 모양이 아니면 그 칸의 오류(400) */
function addressOf(f: RequestFields, name: string): string {
  const value = f.text(name, 254).trim().toLowerCase();
  if (value && !MailMessage.isAddress(value)) f.reject(name, '메일 주소 모양이 아니에요');
  return value;
}

/** 그 주소의 방문자 줄들 (앱 구독 · 받는 사람 목록. 회원 · 가입자 줄은 빼고) */
async function visitorRows(work: Work, space: string, address: string): Promise<SubscriberRow[]> {
  return work.sql<SubscriberRow[]>`
    SELECT * FROM email.subscribers
    WHERE address = ${address} AND member_id IS NULL AND account_id IS NULL
      AND (space_id = ${space} OR space_id IS NULL)`;
}

type Target = { kind: 'app' | 'list'; id: string; posts: boolean; news: boolean };
type AddInput = { address: string; name: string | null; targets: readonly Target[] };

/**
 * POST /api/p/email/people/add { address, name?, targets: [{ kind: app · list, id, posts?, news? }] } (관리자):
 * 앱 · 목록마다 확인을 기다리는 줄을 만든다 (확인 메일은 에이전트가 보낸다). 이미 그 앱 · 목록에 있는 주소면 409, 하나도 만들지 않는다
 */
export class PeopleAdd extends Command<AddInput> {
  readonly name = 'peopleAdd';
  readonly allow = Operation.OWNER;

  input(raw: unknown): AddInput {
    // 받을 것(posts · news)은 참 · 거짓, 적지 않으면 켠다
    const given = (raw as { targets?: unknown } | null)?.targets;
    const flag = (i: number, name: string) =>
      !Array.isArray(given) || (given[i] as Record<string, unknown> | null)?.[name] !== false;
    return this.fields(raw, (f) => {
      const targets = f.nestedList('targets', 30).map((t, i): Target => {
        const kind = t.text('kind', 4);
        if (kind !== 'app' && kind !== 'list') t.reject('kind', 'app · list 가운데 하나예요');
        const id = t.uuid('id');
        return {
          kind: kind === 'list' ? 'list' : 'app',
          id,
          posts: flag(i, 'posts'),
          news: flag(i, 'news'),
        };
      });
      if (targets.length === 0) f.reject('targets', '받을 앱 · 목록을 하나 이상 골라요');
      const name = f.optionalText('name', 40)?.replace(/\s+/g, ' ').trim() || null;
      return { address: addressOf(f, 'address'), name, targets };
    });
  }

  async run(work: Work, actor: Actor, input: AddInput): Promise<DoneView> {
    const space = actor.requireSpace();
    const apps = input.targets.filter((t) => t.kind === 'app');
    const names =
      apps.length > 0
        ? await work.lookup(
            'app',
            apps.map((t) => t.id),
          )
        : new Map();
    const rows: Partial<RowOf<typeof subscribers>>[] = [];
    const appToken = newToken();
    const listToken = newToken();
    for (const t of input.targets) {
      if (t.kind === 'app' && !t.posts && !t.news)
        throw new RuleViolation('앱마다 새 글 소식 · 앱 소식 가운데 하나는 켜요');
      const name =
        t.kind === 'app'
          ? names.get(t.id)
          : (await work.row(lists, { id: t.id, space_id: space }))?.name;
      if (!name)
        throw new NotFound(t.kind === 'app' ? '공개한 앱만 더할 수 있어요' : '없는 목록이에요');
      const taken =
        t.kind === 'app'
          ? await work.row(subscribers, { app_id: t.id, address: input.address, member_id: null })
          : await work.row(subscribers, { list_id: t.id, address: input.address });
      if (taken) throw new Conflict(`이미 ${name}에 있는 주소예요`);
      rows.push({
        space_id: space,
        ...(t.kind === 'app' ? { app_id: t.id } : { list_id: t.id }),
        app_name: name.slice(0, 100),
        person_name: input.name,
        address: input.address,
        status: 'pending',
        token: t.kind === 'app' ? appToken : listToken,
        gets_posts: t.kind === 'list' || t.posts,
        gets_news: t.kind === 'list' || t.news,
      });
    }
    for (const row of rows) await work.insertRows(subscribers, row);
    return new DoneView(true);
  }
}

type MoveInput = { address: string; to: string };

/**
 * POST /api/p/email/people/move { address, to } (관리자): 구독자의 주소 바꾸기. 확인을 마친 줄은 새 주소의 확인을 기다리고
 * (그동안 지금 주소로 받는다), 아직 확인 전인 줄은 새 주소로 바꿔 확인 메일을 다시 보낸다. 새 주소가 이미 그 앱 · 목록에 있으면 409
 */
export class PeopleMove extends Command<MoveInput> {
  readonly name = 'peopleMove';
  readonly allow = Operation.OWNER;

  input(raw: unknown): MoveInput {
    return this.fields(raw, (f) => {
      const address = addressOf(f, 'address');
      const to = addressOf(f, 'to');
      if (to && to === address) f.reject('to', '지금 주소와 같아요');
      return { address, to };
    });
  }

  async run(work: Work, actor: Actor, input: MoveInput): Promise<DoneView> {
    const space = actor.requireSpace();
    const rows = await visitorRows(work, space, input.address);
    if (rows.length === 0) throw new NotFound('바꿀 구독자가 없어요 (회원 주소는 회원이 바꿔요)');
    for (const r of rows) {
      const taken = await visitorRows(work, space, input.to);
      const same = taken.find(
        (t) => (r.app_id && t.app_id === r.app_id) || (r.list_id && t.list_id === r.list_id),
      );
      if (same) throw new Conflict(`새 주소가 이미 ${same.app_name ?? '그곳'}에 있어요`);
    }
    const token = newToken();
    const fresh = newToken();
    for (const r of rows)
      await work.updateRows(
        subscribers,
        r.status === 'active'
          ? { move_to: input.to, move_token: token, move_sent_at: null }
          : {
              address: input.to,
              token: fresh,
              confirm_sent_at: null,
              move_to: null,
              move_token: null,
            },
        { id: r.id },
      );
    return new DoneView(true);
  }
}

type AddressInput = { address: string };

/** POST /api/p/email/people/move/cancel { address } (관리자): 주소 바꾸기 요청을 거둔다 (지금 주소는 그대로) */
export class MoveCancel extends Command<AddressInput> {
  readonly name = 'peopleMoveCancel';
  readonly allow = Operation.OWNER;

  input(raw: unknown): AddressInput {
    return this.fields(raw, (f) => ({ address: addressOf(f, 'address') }));
  }

  async run(work: Work, actor: Actor, input: AddressInput): Promise<DoneView> {
    const rows = await visitorRows(work, actor.requireSpace(), input.address);
    const moving = rows.filter((r) => r.move_token !== null);
    for (const r of moving)
      await work.updateRows(
        subscribers,
        { move_to: null, move_token: null, move_sent_at: null },
        { id: r.id },
      );
    return new DoneView(moving.length > 0);
  }
}

type RemoveInput = { address: string | null; member: string | null };

/**
 * POST /api/p/email/people/remove { address } 또는 { member } (관리자): 그 사람의 받는 곳을 모두 끊는다.
 * 방문자 줄은 주소째 지우고, 회원 · 가입자 줄은 코어가 동의를 끈다 (회원 · 계정은 지우지 않는다). 회원 알림도 끈다
 */
export class PersonRemoveAll extends Command<RemoveInput> {
  readonly name = 'peopleRemove';
  readonly allow = Operation.OWNER;

  input(raw: unknown): RemoveInput {
    return this.fields(raw, (f) => {
      const address = f.optionalText('address', 254)?.trim().toLowerCase() || null;
      const member = f.optionalText('member', 36);
      if (!address && !member) f.reject('address', '주소나 회원 id를 적어요');
      if (member && !/^[0-9a-f-]{36}$/.test(member)) f.reject('member', 'uuid 모양이 아니에요');
      return { address, member };
    });
  }

  async run(work: Work, actor: Actor, input: RemoveInput): Promise<DoneView> {
    const space = actor.requireSpace();
    const rows = input.address
      ? await work.sql<SubscriberRow[]>`
          SELECT * FROM email.subscribers
          WHERE address = ${input.address} AND (space_id = ${space} OR space_id IS NULL)`
      : [];
    for (const r of rows) {
      await dropRow(work, r);
      if (r.member_id) await notifyOff(work, r.member_id);
    }
    if (input.member) await notifyOff(work, input.member);
    if (rows.length === 0 && !input.member) throw new NotFound('없는 받는 사람이에요');
    return new DoneView(true);
  }
}
