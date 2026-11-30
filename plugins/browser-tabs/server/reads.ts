import {
  Actor,
  Command,
  NotFound,
  Operation,
  Read,
  type RequestFields,
  Rule,
  RuleViolation,
  type Work,
} from '../../../apps/server/src/plugin-api';
import { LiveBrowser } from './live';
import type { LoginInbox } from './login-inbox';
import { clicks, reads, runs } from './schema';
import { PendingView, ReadListView, ReadView, SavedView } from './views';

// browser-tabs의 동작 가운데 탭 읽기 (AI 없음). 입구(REST · MCP)는 목록 파일이 정하고, 순서(권한 → 입력 → 일 → View)는 코어가 지킨다.
// 표는 자기 스키마(browser_tabs)뿐이고, 읽기 · 쓰기는 코어의 조건 규칙(work.rows · insertRows …)으로 쓴다.
// 사이트는 sites.ts, 결재된 클릭은 clicks.ts, 화면은 shots.ts, 결재 이벤트는 approvals.ts

const REQUESTED = 'requested';
const DONE = 'done';
const FAILED = 'failed';

/** GET /api/p/browser-tabs/reads: 최근 요청과 결과 (주인) */
export class ListReads extends Read<null> {
  static readonly LIMIT = 50;
  private static readonly COLUMNS = [
    'id',
    'space_id',
    'url',
    'status',
    'title',
    'body',
    'error',
    'requested_at',
    'read_at',
    'version',
    'agent_id',
    'request_id',
    'want_shot',
  ] as const;
  readonly name = 'list';
  readonly allow = Operation.OWNER;

  input(): null {
    return null;
  }

  async run(work: Work, actor: Actor): Promise<ReadListView> {
    const rows = await work.rows(
      reads,
      { space_id: actor.requireSpace() },
      // 화면 그림(shot)은 목록에 싣지 않는다 (줄마다 280KB까지)
      { order: ['id desc'], limit: ListReads.LIMIT, columns: ListReads.COLUMNS },
    );
    return new ReadListView(rows.map((r) => new ReadView({ ...r, shot: null })));
  }
}

/** POST /api/p/browser-tabs/reads { url }: 읽어 달라고 한다 (주인). 러너가 browser_tab_pending으로 가져간다 */
export class RequestRead extends Command<{ url: string }> {
  readonly name = 'request';
  readonly allow = Operation.OWNER;

  input(raw: unknown): { url: string } {
    return this.fields(raw, (f) => ({ url: f.text('url', 2000) }));
  }

  async run(work: Work, actor: Actor, input: { url: string }): Promise<ReadListView> {
    if (!/^https?:\/\//.test(input.url)) throw new RuleViolation('http · https 주소만 읽어요');
    const space = actor.requireSpace();
    await work.insertRows(reads, { space_id: space, url: input.url });
    const rows = await work.rows(reads, { space_id: space }, { order: ['id desc'], limit: 1 });
    return new ReadListView(rows.map((r) => new ReadView(r)));
  }
}

/**
 * MCP browser_tab_pending: 읽어 달라는 주소들, 오래된 것부터 (러너). 답에 이 러너가 꺼낼 다른 일이 있는지(waiting: 결재된 클릭 · 로그인 카드 · 사이트 도구 실행)도
 * 함께 싣는다 (2026-11-28 정리 B14): 러너는 이 하나만 자주 묻고 나머지는 있다고 할 때만(과 1분마다 한 번) 꺼낸다
 */
export class PendingReads extends Read<null> {
  static readonly LIMIT = 5;
  readonly name = 'pending';
  readonly allow = Actor.RUN;

  constructor(
    private readonly logins: LoginInbox,
    private readonly live: LiveBrowser = new LiveBrowser(),
    private readonly siteLimit = 3,
  ) {
    super();
  }

  input(): null {
    return null;
  }

  async run(work: Work, actor: Actor): Promise<PendingView> {
    const rows = await work.rows(
      reads,
      { space_id: actor.requireSpace(), status: REQUESTED },
      { order: ['id'], limit: PendingReads.LIMIT },
    );
    const space = actor.requireSpace();
    const runner = actor.id ?? '';
    const click = await work.row(clicks, {
      space_id: space,
      runner_id: runner,
      status: 'approved',
    });
    const run = await work.row(runs, { space_id: space, status: 'queued' });
    return new PendingView(
      rows,
      {
        clicks: click !== null,
        logins: this.logins.waiting(space, runner),
        runs: run !== null,
      },
      { humanBusy: this.live.busy(space).map((h) => h.domain), siteLimit: this.siteLimit },
    );
  }
}

type SaveInput = {
  id: string;
  title: string | null;
  body: string | null;
  error: string | null;
  shot: Buffer | null;
};

/** 화면 그림의 한도 (표의 CHECK와 같다: MCP 본문 512KB 안에 글과 함께 든다) */
const SHOT_MAX = 280 * 1024;

/** MCP browser_tab_save: 읽은 결과를 남긴다 (러너). 요청 하나에 한 번만 */
export class SaveRead extends Command<SaveInput> {
  readonly name = 'save';
  readonly allow = Actor.RUN;

  input(raw: unknown): SaveInput {
    return this.fields(raw, (f) => ({
      id: f.uuid('id'),
      title: f.optionalText('title', 300),
      body: f.optionalText('body', 200_000),
      error: f.optionalText('error', 500),
      shot: shotOf(f),
    }));
  }

  async run(work: Work, actor: Actor, input: SaveInput): Promise<SavedView> {
    const status = input.error ? FAILED : DONE;
    const shot = input.error ? null : input.shot;
    const saved = await work.updateRows(
      reads,
      {
        status,
        title: input.title,
        body: input.body,
        error: input.error,
        ...(shot ? { shot } : {}),
        read_at: Rule.now,
      },
      { id: input.id, space_id: actor.requireSpace(), status: REQUESTED },
    );
    if (saved === 0) throw new NotFound('기다리는 요청이 아니에요 (없거나 이미 남겼어요)');
    return new SavedView(input.id, status);
  }
}

/** 화면 그림 칸 (base64 JPEG · PNG, SHOT_MAX까지): 형식은 앞부분으로만 본다 */
function shotOf(f: RequestFields): Buffer | null {
  const text = f.optionalText('shot', Math.ceil((SHOT_MAX * 4) / 3) + 4);
  if (text === null) return null;
  const bytes = Buffer.from(text, 'base64');
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const png = bytes.subarray(0, 4).toString('hex') === '89504e47';
  if (!jpeg && !png) f.reject('shot', 'JPEG · PNG 그림의 base64예요');
  if (bytes.length > SHOT_MAX) f.reject('shot', `그림은 ${SHOT_MAX / 1024}KB까지예요`);
  return bytes;
}
