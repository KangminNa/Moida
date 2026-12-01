import {
  type Actor,
  Command,
  NotFound,
  Operation,
  Read,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { dropQueued } from './people-admin';
import { type PrefsRow, PrefsView } from './people-views';
import { subscribers } from './schema';

// 받는 것 바꾸기 화면 (2026-12-01, 메일의 "받는 것 바꾸기" 링크 · 관리자가 켜자고 한 확인 메일: 스토어의 ?mail=prefs&token=…).
// 본인만 켤 수 있다 (원칙 7 · 8: 관리자의 켜기는 asked로만 남고, 여기서 그 사람이 골라야 켜진다). 끄기도 여기서.
// 열쇠는 구독 · 해지 링크와 같은 것 (한 번의 신청에 앱 여러 개면 함께 보인다). 모두 끊기는 해지 링크

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

function tokenOf(raw: unknown): string {
  const token = String((raw as { token?: unknown } | null)?.token ?? '');
  if (!TOKEN.test(token)) throw new NotFound('바꿀 구독이 없어요');
  return token;
}

async function rowsOf(work: Work, token: string): Promise<PrefsRow[]> {
  const rows = await work.sql<PrefsRow[]>`
    SELECT id, app_name, member_id, status, gets_posts, gets_news, asked FROM email.subscribers
    WHERE token = ${token} AND list_id IS NULL AND account_id IS NULL ORDER BY created_at`;
  if (rows.length === 0) throw new NotFound('바꿀 구독이 없어요 (해지했거나 7일이 지났어요)');
  return rows;
}

/** GET /api/p/email/prefs/:token (메일의 링크를 연 사람): 앱마다 받는 것 */
export class PrefsRead extends Read<{ token: string }> {
  readonly name = 'prefs';
  readonly allow = Operation.ANYONE;

  input(raw: unknown): { token: string } {
    return { token: tokenOf(raw) };
  }

  async run(work: Work, _actor: Actor, input: { token: string }): Promise<PrefsView> {
    return new PrefsView(await rowsOf(work, input.token));
  }
}

type SaveInput = { token: string; id: string; posts: boolean; news: boolean };

/** POST /api/p/email/prefs/:token { id, posts, news } (그 사람): 한 앱의 받는 것을 정한다. 켜자고 한 것(asked)은 지운다 */
export class PrefsSave extends Command<SaveInput> {
  readonly name = 'prefsSave';
  readonly allow = Operation.ANYONE;

  input(raw: unknown): SaveInput {
    const token = tokenOf(raw);
    return this.fields(raw, (f) => ({
      token,
      id: f.uuid('id'),
      posts: f.boolean('posts'),
      news: f.boolean('news'),
    }));
  }

  async run(work: Work, _actor: Actor, input: SaveInput): Promise<PrefsView> {
    const row = (await rowsOf(work, input.token)).find((r) => r.id === input.id);
    if (!row) throw new NotFound('바꿀 구독이 없어요');
    if (row.status !== 'active') throw new RuleViolation('구독 확인부터 해요 (확인 메일의 단추)');
    if (row.gets_posts && !input.posts) await dropQueued(work, row.id, 'post');
    if (row.gets_news && !input.news) await dropQueued(work, row.id, 'app');
    await work.updateRows(
      subscribers,
      { gets_posts: input.posts, gets_news: input.news, asked: [] },
      { id: row.id },
    );
    return new PrefsView(await rowsOf(work, input.token));
  }
}
