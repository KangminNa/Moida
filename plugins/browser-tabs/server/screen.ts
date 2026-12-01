import {
  type Actor,
  Operation,
  Read,
  type RequestFields,
} from '../../../apps/server/src/plugin-api';
import { LiveBrowser } from './live';
import { BrowserScreenGateway } from './screen.gateway';
import { type ScreenAction, ScreenActions } from './screen-actions';
import type { CastFit } from './screen-cast';
import { ScreenCastGateway } from './screen-cast.gateway';
import { ScreenStream } from './screen-stream';
import { ControlledView, ScreenView } from './views';

// 콘솔에서 서버 브라우저를 보고 누르기 (2026-11-14). 영상(neko · UDP) 대신 화면 그림을 HTTPS로 받고, 클릭 · 입력을 보낸다.
// 로그인된 브라우저를 움직이는 길이라 관리자만. 표를 쓰지 않으니 트랜잭션 없이 돈다 (Read): 바깥 호출을 트랜잭션 안에서 기다리지 않는다.

/** 화면을 보는 쪽: 고른 탭과 그림을 맞출 크기 · 화질 (주소의 값이라 글자로 온다) */
type ViewInput = { tab: string | null; fit: CastFit };

/** 주소의 ?값 하나를 0 이상의 정수로. 없으면 null, 틀리면 그 칸의 오류 */
function countOf(f: RequestFields, raw: unknown, name: string, max: number): number | null {
  const text = (raw as Record<string, unknown> | null)?.[name];
  if (text === undefined || text === '') return null;
  const value = Number(text);
  if (Number.isSafeInteger(value) && value >= 0 && value <= max) return value;
  f.reject(
    name,
    max === Number.MAX_SAFE_INTEGER
      ? '0 이상의 정수여야 해요'
      : `0에서 ${max} 사이의 정수여야 해요`,
  );
  return null;
}

/** tab · width(그림이 그려질 폭, 기기 픽셀) · slow(1이면 느린 연결) */
function viewOf(f: RequestFields, raw: unknown): ViewInput {
  const tab = f.optionalText('tab', 64);
  if (tab && !BrowserScreenGateway.TAB_ID.test(tab)) f.reject('tab', '맞지 않는 탭 id예요');
  const width = countOf(f, raw, 'width', 20_000);
  const slow = (raw as Record<string, unknown> | null)?.slow === '1';
  return { tab, fit: ScreenCastGateway.fitOf(width, slow) };
}

/**
 * GET /api/p/browser-tabs/screen/stream?tab=&width=&slow=&follow=: 탭 목록과 고른 탭의 화면 그림을 SSE로 (관리자, 2026-11-29).
 * Chrome이 그림을 보내면 바로 내보내고, 연결이 느리면 밀린 그림을 버린다 (screen-stream.ts). follow=1이면 보는 중에 새로 생긴
 * 탭으로 옮긴다. 콘솔은 이것을 먼저 열고, 열리지 않으면 아래 긴 물음(GET screen)으로 돌아간다
 */
export class ScreenStreamRead extends Read<ViewInput & { follow: boolean }> {
  readonly name = 'screenStream';
  readonly allow = Operation.OWNER;

  constructor(
    private readonly screen: BrowserScreenGateway,
    private readonly cast: ScreenCastGateway,
    private readonly live?: LiveBrowser,
  ) {
    super();
  }

  /** follow=1이면 새 탭을 따라간다 (콘솔의 화면. 승인 카드는 보내지 않는다) */
  input(raw: unknown): ViewInput & { follow: boolean } {
    return this.fields(raw, (f) => ({
      ...viewOf(f, raw),
      follow: (raw as Record<string, unknown> | null)?.follow === '1',
    }));
  }

  async run(
    _work: unknown,
    actor: Actor,
    input: ViewInput & { follow: boolean },
  ): Promise<ScreenStream> {
    // 사람이 화면을 조작하는 중이면 새 탭으로 옮기지 않고 알리기만 (화면을 뺏지 않는다, 2026-11-30)
    const live = this.live;
    const space = actor.spaceId;
    const busy = live && space ? () => live.recent(space) : () => false;
    return new ScreenStream(this.screen, this.cast, input.tab, input.fit, input.follow, busy);
  }
}

/**
 * GET /api/p/browser-tabs/screen?tab=&after=&width=&slow=: 탭 목록과 고른 탭의 화면 그림 (관리자). SSE가 열리지 않을 때의 길.
 * after(받은 마지막 그림 번호)보다 새 그림이 오면 바로, 없으면 몇 초 기다렸다가 그림 없이(image null, 화면 그대로) 답한다 (2026-11-26).
 * 콘솔은 답을 받자마자 다시 묻는다: 화면이 바뀌는 만큼 그림이 오고, 그대로면 몇 초에 한 번만 오간다.
 * 새 탭 따라가기(follow)는 흘려받기에만 있다: 물음마다 따로라 "처음 목록"을 서버가 들고 있지 않다 (콘솔이 앞의 목록과 견준다)
 */
export class ScreenRead extends Read<ViewInput & { after: number }> {
  readonly name = 'screen';
  readonly allow = Operation.OWNER;

  constructor(
    private readonly screen: BrowserScreenGateway,
    private readonly cast: ScreenCastGateway,
  ) {
    super();
  }

  input(raw: unknown) {
    return this.fields(raw, (f) => ({
      ...viewOf(f, raw),
      after: countOf(f, raw, 'after', Number.MAX_SAFE_INTEGER) ?? 0,
    }));
  }

  async run(
    _work: unknown,
    _actor: unknown,
    input: ViewInput & { after: number },
  ): Promise<ScreenView> {
    const { tabs, tab } = await this.screen.pick(input.tab);
    // 고른 탭이 바뀌었으면(닫힘 · 처음) 그 탭의 첫 그림부터
    const after = tab === input.tab ? input.after : 0;
    const frame = await this.cast.frame(tab, after, ScreenCastGateway.WAIT_MS, input.fit);
    return new ScreenView(tabs, tab, frame);
  }
}

type ControlInput = { tab: string; action: ScreenAction };

/**
 * POST /api/p/browser-tabs/screen/control: 탭 하나에 클릭(더블클릭) · 끌기 · 마우스 올리기 · 스크롤 · 글자 · 키(조합) · 이동 ·
 * 뒤로 · 앞으로 · 새로고침 · 앞으로 가져오기 · 새 탭 · 탭 닫기 (관리자). 새 탭이면 그 탭의 id를 돌려준다
 */
export class ScreenControl extends Read<ControlInput> {
  readonly name = 'screenControl';
  readonly allow = Operation.OWNER;
  /** 좌표 · 스크롤의 범위 (CSS 픽셀) */
  private static readonly SPAN = 20_000;
  private static readonly TEXT_MAX = 2_000;
  private static readonly URL_MAX = 2_000;

  constructor(
    private readonly cast: ScreenCastGateway,
    private readonly screen?: BrowserScreenGateway,
    private readonly live?: LiveBrowser,
  ) {
    super();
  }

  input(raw: unknown): ControlInput {
    return this.fields(raw, (f) => {
      const tab = f.text('tab', 64);
      if (tab && !BrowserScreenGateway.TAB_ID.test(tab)) f.reject('tab', '맞지 않는 탭 id예요');
      return { tab, action: ScreenControl.actionOf(f) };
    });
  }

  async run(_work: unknown, actor: Actor, input: ControlInput): Promise<ControlledView> {
    const opened = await this.cast.control(input.tab, input.action);
    // 앞으로 가져오기는 보는 것뿐이라 "사람이 쓰는 중"으로 적지 않는다 (대화 옆 칸이 일의 탭을 열 때마다 보낸다, 2026-12-01)
    if (input.action.type !== 'activate') await this.used(actor, opened ?? input.tab);
    return new ControlledView(opened);
  }

  /** 사람이 그 탭의 사이트를 쓰는 중이라고 적는다 (그 사이트의 자동 사이트 일이 기다린다, 2026-11-30). 실패는 조작을 막지 않는다 */
  private async used(actor: Actor, tab: string): Promise<void> {
    if (!this.screen || !this.live || !tab) return;
    const url = await this.screen
      .pick(tab)
      .then(({ tabs }) => tabs.find((t) => t.id === tab)?.url ?? '')
      .catch(() => '');
    const domain = LiveBrowser.domainOf(url);
    if (domain) this.live.touch(actor.requireSpace(), domain);
  }

  /** 동작의 종류에 따라 칸을 읽는다. 모르는 종류 · 키 · http(s)가 아닌 주소는 그 칸의 오류로 */
  private static actionOf(f: RequestFields): ScreenAction {
    const span = ScreenControl.SPAN;
    const type = f.text('type', 20);
    const at = () => ({ x: f.integer('x', 0, span), y: f.integer('y', 0, span) });
    switch (type) {
      case 'click':
        return { type, ...at(), count: f.optionalInteger('count', 1, 2) ?? 1 };
      case 'press':
      case 'move':
      case 'release':
      case 'hover':
        return { type, ...at() };
      case 'scroll':
        return { type, ...at(), dy: f.integer('dy', -span, span) };
      case 'text':
        return { type, text: f.text('text', ScreenControl.TEXT_MAX) };
      case 'key': {
        const key = f.text('key', 20);
        const mods = f.optionalInteger('mods', 0, 15) ?? 0;
        if (key && !ScreenActions.KEY_NAMES.includes(key))
          f.reject('key', `보낼 수 있는 키는 ${ScreenActions.KEY_NAMES.join(' · ')}예요`);
        else if (ScreenActions.bareLetter(key, mods))
          f.reject('key', '글자 키는 Ctrl · Cmd와 함께만 보내요 (그냥 글자는 text로)');
        return { type, key, mods };
      }
      case 'newTab': {
        const url = f.optionalText('url', ScreenControl.URL_MAX);
        if (url && !/^https?:\/\//i.test(url)) f.reject('url', 'http · https 주소만 열 수 있어요');
        return { type, url: url || null };
      }
      case 'closeTab':
        return { type };
      case 'navigate': {
        const url = f.text('url', ScreenControl.URL_MAX);
        if (url && !/^https?:\/\//i.test(url)) f.reject('url', 'http · https 주소만 열 수 있어요');
        return { type, url };
      }
      case 'back':
      case 'forward':
      case 'reload':
      case 'activate':
        return { type };
      default:
        f.reject(
          'type',
          '동작은 click · press · move · release · hover · scroll · text · key · navigate · back · forward · reload · activate · newTab · closeTab 중 하나예요',
        );
        return { type: 'activate' };
    }
  }
}
