import { SHIP_ACTS } from '../ship/ship-words';
import type { ShipPlea, WorkShips } from '../ship/work-ships';
import { LocalRefusal } from './local-scripts';

type Args = Readonly<Record<string, unknown>>;

const TITLE_MAX = 200;
const BODY_MAX = 20_000;
const EXCEPT_MAX = 100;

const WILL = {
  commit: '이 차례가 끝나면 앱이 커밋한다.',
  push: '이 차례가 끝나면 앱이 커밋하고 올린다.',
  pr: '이 차례가 끝나면 앱이 커밋하고 올린 뒤 PR을 연다.',
} as const;
const SHOWN = '결과는 앱의 브랜치 칸에 보인다. 아직 한 것이 아니니 했다고 적지 않는다.';
const FILLED =
  '사람이 이번 말에서 시킨 것으로 읽히지 않아 앱의 브랜치 칸만 채웠다. 사람이 보고 누르면 된다고 답에 적는다.';

// pc_ship (docs/허브.md 5d-4장): 커밋 · 올리기 · PR을 앱에 청한다. 할지는 앱이 사람의 말을 직접 읽고 정한다 (WorkShips)
export class PcShipTool {
  static readonly NAME = 'pc_ship';

  constructor(private readonly ships: Pick<WorkShips, 'plea'>) {}

  async call(taskId: string, a: Args): Promise<object> {
    const got = await this.ships.plea(taskId, PcShipTool.read(a));
    if ('refused' in got) throw new LocalRefusal('refused', got.refused);
    const { will, follow } = got;
    const asked = a.follow === true && follow === null;
    return {
      will,
      follow,
      note: [
        will ? `${WILL[will]} ${SHOWN}` : a.act === undefined ? '' : FILLED,
        asked && 'CI 이어 고치기는 사람이 말하지 않아 켜지 않았다.',
      ]
        .filter(Boolean)
        .join(' '),
    };
  }

  private static read(a: Args): ShipPlea {
    const act = SHIP_ACTS.find((one) => one === a.act) ?? null;
    if (a.act !== undefined && act === null) throw bad('act', 'commit · push · pr 중 하나예요');
    const title = PcShipTool.text(a, 'title', TITLE_MAX);
    if (act !== null && (title === '' || title.includes('\n')))
      throw bad('title', `1~${TITLE_MAX}자 한 줄이어야 해요`);
    const except = a.except ?? [];
    if (
      !Array.isArray(except) ||
      except.length > EXCEPT_MAX ||
      !except.every((e) => typeof e === 'string' && e.trim() !== '')
    )
      throw bad('except', `경로 ${EXCEPT_MAX}개까지의 목록이에요`);
    if (a.follow !== undefined && typeof a.follow !== 'boolean')
      throw bad('follow', 'true나 false예요');
    const follow = typeof a.follow === 'boolean' ? a.follow : null;
    if (act === null && follow === null) throw bad('act', 'act나 follow를 적어요');
    return { act, title, body: PcShipTool.text(a, 'body', BODY_MAX), except, follow };
  }

  private static text(a: Args, key: string, max: number): string {
    const v = a[key] ?? '';
    if (typeof v !== 'string' || v.length > max) throw bad(key, `${max}자까지의 글이에요`);
    return v.trim();
  }
}

const bad = (key: string, why: string) => new LocalRefusal('invalid_input', `${key}: ${why}`);
