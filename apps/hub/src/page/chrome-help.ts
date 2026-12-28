import type { DeskClient } from '../desktop/desk-client';
import type { DeskNode } from '../desktop/desk-tree';
import type { DeskWindow } from '../desktop/desk-watch';
import { HandError } from '../hands';
import type { Door } from './chrome-door';
import { ALLOW_WORDS } from './chrome-words';

// "Chrome 직접 연결"을 켠 사람 대신 Chrome의 설정을 켜고, 허용할지 묻는 창에서 허용을 누른다 (docs/허브.md 8n장).
// 스위치를 켠 것이 허락이다. 우리가 연결을 청한 사이에 새로 뜬 창 하나만, 제목과 두 단추의 글이 모두 맞을 때만 누른다.
// 웹 페이지가 흉내 낸 창은 문서 안에 있어 보지 않는다. 둘이 떠 있거나 모르는 글이면 사람이 누른다

/** done(됐다) · none(지금 할 수 없다: Chrome 창이 없음) · failed(했는데 안 됐다) */
export type SettingEnd = 'done' | 'none' | 'failed';
/** 묻는 창을 기다려 누른다. going이 false가 되면(붙었거나 거절) 끝. 못 찾으면 false */
export type Allow = (going: () => boolean) => Promise<boolean>;

export interface ChromeHelp {
  /** Chrome의 원격 디버깅 설정을 켜거나 끈다. 새 탭을 잠깐 열어 키보드로 한다 */
  setting(on: boolean): Promise<SettingEnd>;
  /** 연결을 청하기 바로 전에 부른다. 이미 묻는 창이 떠 있으면(누구의 것인지 모른다) null */
  ready(): Promise<Allow | null>;
}

type Shown = DeskWindow & { readonly here?: boolean; readonly minimized?: boolean };

const PAGE = 'chrome://inspect/#remote-debugging';
/** 이 화면은 어느 언어의 Chrome에서도 영어다 */
const BOX = 'Allow remote debugging for this browser instance';
/** 주소를 칠 때 Chrome이 제 창으로 띄우는 추천 목록. 이 이름은 어느 언어에서도 같다 */
const HINTS = 'Omnibox Popup';
const NODES = 600;
const WINDOWS = 8;
const LOOK_MS = 400;
/** 설정 화면이 뜨기를 · 묻는 창이 뜨기를 보는 횟수 */
const PAGE_TRIES = 20;
const PRESS_LOOKS = 4;
const ASK_TRIES = 25;

const plain = (text: string) => text.replace(/\s+/g, ' ').trim();

export class DeskChromeHelp implements ChromeHelp {
  private readonly app: string;
  private readonly mod: string;

  constructor(
    private readonly desk: DeskClient,
    private readonly door: Door,
    mac = process.platform === 'darwin',
    private readonly wait = (ms: number): Promise<unknown> => new Promise((r) => setTimeout(r, ms)),
  ) {
    this.app = mac ? 'google chrome' : 'chrome';
    this.mod = mac ? 'cmd' : 'ctrl';
  }

  async setting(on: boolean): Promise<SettingEnd> {
    const before = await this.front().catch(() => null);
    const window = await this.usable().catch(() => null);
    if (window === null) return 'none';
    try {
      return (await this.flip(window, on)) ? 'done' : 'failed';
    } catch {
      return 'failed';
    } finally {
      await this.back(before);
    }
  }

  async ready(): Promise<Allow | null> {
    try {
      const before = await this.front();
      if ((await this.asking()).length > 0) return null;
      return (going) => this.allow(going, before);
    } catch {
      return null;
    }
  }

  private async allow(going: () => boolean, before: DeskWindow | null): Promise<boolean> {
    try {
      for (let i = 0; i < ASK_TRIES && going(); i++) {
        const found = await this.asking();
        // 둘이면 하나는 다른 프로그램의 것이다: 고르지 않는다
        if (found.length > 1) return false;
        const one = found[0];
        // 그 창의 나무를 다시 읽은 것이 마지막이어야 ref가 맞다
        if (one && going() && (await this.sure(one.window)) === one.ref) await this.press(one.ref);
        await this.wait(LOOK_MS);
      }
      return !going();
    } catch {
      return !going();
    } finally {
      // Chrome은 묻는 창을 띄우며 앞으로 나온다: 사람이 쓰던 창을 돌려준다
      if (!going()) await this.back(before);
    }
  }

  /** 허용 누르기. 그 창에만 보낼 수 없으면 접근성 동작으로 (묻는 창은 뜰 때 이미 앞으로 나온다). 안 됐으면 다음에 다시 */
  private async press(ref: string): Promise<void> {
    const act = { ref, do: 'invoke' };
    await this.desk.call('act', { ...act, quiet: true }).catch(async (e: unknown) => {
      if (e instanceof HandError && e.code === 'needs_front') await this.desk.call('act', act);
    });
  }

  /** 설정 화면을 새 탭에 열어 상자를 on으로 맞추고 그 탭을 닫는다 */
  private async flip(window: string, on: boolean): Promise<boolean> {
    if (!(await this.focus(window))) return false;
    await this.keys(window, `${this.mod}+t`);
    await this.wait(LOOK_MS);
    if (!(await this.isFront(window))) return false;
    await this.desk.call('text', { text: PAGE });
    await this.keys(window, 'enter');
    let seen = false;
    let done = false;
    for (let i = 0, presses = 0, next = 0; i < PAGE_TRIES && !done; i++) {
      await this.wait(LOOK_MS);
      // 화면이 바뀌는 중에는 읽기가 실패하기도 한다: 다음에 다시 본다
      const box = await this.shownBox(window).catch(() => null);
      if (box) seen = true;
      // 막 열렸을 때는 눌리지 않는 상자다. 회사 정책으로 막은 Chrome은 계속 그렇다
      if (!box?.enabled) continue;
      if ((await this.isOn(box)) === on) done = true;
      else if (i >= next) {
        await this.flick(window, box.ref, presses++ % 2 === 1).catch(() => null);
        // 누른 것이 화면에 보일 때까지 기다린다: 두 번 눌러 되돌리지 않게
        next = i + PRESS_LOOKS;
      }
    }
    // 우리가 연 탭인 것을 본 때만 닫는다
    if (seen) await this.keys(window, `${this.mod}+w`);
    return done;
  }

  /** 켜져 있나. macOS의 Chrome은 상자의 값을 주지 않을 때가 있다: 그때는 연결할 주소가 열렸는지로 안다 */
  private async isOn(box: DeskNode): Promise<boolean> {
    if (box.checked) return box.checked === 'on';
    return (await this.door.address()) !== null;
  }

  /** 상자 누르기 (접근성 동작, 받지 않으면 마우스). 안 됐으면 키보드(초점 → 스페이스)로 */
  private async flick(window: string, ref: string, keyboard: boolean): Promise<void> {
    if (!(await this.isFront(window))) return;
    if (!keyboard) {
      await this.desk.call('act', { ref, do: 'invoke' });
      return;
    }
    await this.desk.call('act', { ref, do: 'focus' });
    await this.keys(window, 'space');
  }

  private async shownBox(window: string): Promise<DeskNode | null> {
    return (await this.inner(window)) ? this.box(window) : null;
  }

  private async box(window: string): Promise<DeskNode | null> {
    const nodes = await this.nodes(window);
    return nodes.find((n) => n.role === 'checkbox' && plain(n.name) === BOX) ?? null;
  }

  /** 지금 떠 있는 묻는 창들과 그 허용 단추 */
  private async asking(): Promise<{ window: string; ref: string }[]> {
    const own: { window: string; ref: string }[] = [];
    const within: typeof own = [];
    for (const { window, title } of (await this.windows()).slice(0, WINDOWS)) {
      const ref = await this.sure(window);
      if (ref === null) continue;
      const named = ALLOW_WORDS.some(([words]) => words === plain(title));
      (named ? own : within).push({ window, ref });
    }
    // Windows에서는 묻는 창 하나가 제 창으로도, 그것을 띄운 Chrome 창 안으로도 보인다: 둘로 세지 않는다
    return own.length >= within.length ? own : within;
  }

  private async sure(window: string): Promise<string | null> {
    const nodes = DeskChromeHelp.outside(await this.nodes(window).catch(() => []));
    const has = (text: string) => nodes.some((n) => plain(n.name) === text);
    const button = (text: string) =>
      nodes.filter((n) => n.role === 'button' && plain(n.name) === text);
    for (const [title, allow, off] of ALLOW_WORDS) {
      if (!has(title) || button(off).length !== 1) continue;
      const press = button(allow);
      if (press.length === 1 && press[0]?.enabled) return press[0].ref;
    }
    return null;
  }

  /** 웹 문서 안의 것을 뺀 나무 */
  private static outside(nodes: readonly DeskNode[]): DeskNode[] {
    let page: number | null = null;
    return nodes.filter((n) => {
      if (page !== null && n.depth > page) return false;
      page = n.role === 'document' ? n.depth : null;
      return page === null;
    });
  }

  /** 주소를 쳐도 되는 평소의 Chrome 창 (앞의 것부터). 시크릿 창과 내려 둔 창은 아니다 */
  private async usable(): Promise<string | null> {
    for (const w of await this.windows()) {
      if (w.minimized || w.here === false) continue;
      const tabs = (await this.desk.call('tabs', { window: w.window }).catch(() => null)) as {
        private?: boolean;
      } | null;
      if (tabs && !tabs.private) return w.window;
    }
    return null;
  }

  private async windows(): Promise<Shown[]> {
    const out = (await this.desk.call('windows', { app: this.app })) as { windows?: Shown[] };
    return (out.windows ?? []).filter(
      (w) => !w.bundle || w.bundle.toLowerCase() === 'com.google.chrome',
    );
  }

  private async nodes(window: string): Promise<DeskNode[]> {
    const out = (await this.desk.call('tree', { window, max: NODES })) as { nodes?: DeskNode[] };
    return out.nodes ?? [];
  }

  /** Chrome 자신의 화면인가 (웹 사이트가 흉내 낸 것이 아니라) */
  private async inner(window: string): Promise<boolean> {
    return ((await this.desk.call('url', { window })) as { inner?: boolean }).inner === true;
  }

  private async front(): Promise<DeskWindow | null> {
    return (await this.desk.call('front')) as DeskWindow | null;
  }

  /** 그 창이 앞인가. 그 창의 주소 칸이 띄운 추천 목록이 앞이면 키는 그대로 그 창으로 간다 */
  private async isFront(window: string): Promise<boolean> {
    const now = await this.front();
    if (now === null || now.window === window) return now !== null;
    return now.app === this.app && !now.title && (await this.hints(now.window, window));
  }

  /** 추천 목록인가: 제목 없는 창 바로 아래가 그 문서이고, 바로 뒤의 Chrome 창이 우리 창 */
  private async hints(popup: string, window: string): Promise<boolean> {
    const [first, next] = await this.windows();
    if (first?.window !== popup || next?.window !== window) return false;
    const top = (await this.nodes(popup).catch(() => []))[1];
    return top?.role === 'document' && top.depth === 1 && plain(top.name) === HINTS;
  }

  private async focus(window: string): Promise<boolean> {
    return ((await this.desk.call('focus', { window })) as { front?: boolean }).front === true;
  }

  /** 키는 앞 창으로 간다: 사람이 다른 창으로 갔으면 치지 않는다 */
  private async keys(window: string, keys: string): Promise<void> {
    if (!(await this.isFront(window))) throw new Error('다른 창이 앞에 왔어요');
    await this.desk.call('keys', { keys });
  }

  private async back(before: DeskWindow | null): Promise<void> {
    if (before === null) return;
    const now = await this.front().catch(() => null);
    // 그 사이 사람이 다른 앱으로 갔으면 그대로 둔다
    if (now?.app !== this.app || now.window === before.window) return;
    await this.desk.call('focus', { window: before.window }).catch(() => null);
  }
}
