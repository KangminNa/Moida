import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HandError } from '../hands';
import { ChromeDoor } from '../page/chrome-door';
import { PageWire } from '../page/page-wire';
import { killTree, OWN_GROUP } from '../process-tree';
import { browserExe } from './browser-exe';

/** 막 꺼진 브라우저가 파일을 잠시 쥐고 있을 수 있다 */
const WIPE = { recursive: true, force: true, maxRetries: 10, retryDelay: 100 } as const;
const OPEN_MS = 20_000;
/** 개발 서버는 처음 여는 페이지를 그때 만든다 */
const ANSWER_MS = 60_000;

/**
 * 창 없이, 빈 프로필로, 이 컴퓨터 밖으로 나가지 못하게.
 * 대리 서버를 아무도 듣지 않는 곳으로 정하면 이름 찾기까지 막힌다. localhost만 거치지 않는다
 */
const FLAGS = [
  '--headless=new',
  '--remote-debugging-port=0',
  '--proxy-server=http://127.0.0.1:9',
  '--proxy-bypass-list=localhost;127.0.0.1;[::1]',
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--disable-background-networking',
  '--disable-component-update',
  '--disable-sync',
  '--hide-scrollbars',
  '--mute-audio',
];

export interface BlankBrowser {
  readonly wire: PageWire;
  /** 끄고 임시 폴더를 지운다 */
  close(): Promise<void>;
}

// 개발 서버의 화면을 여는 브라우저 (docs/허브.md 5d-3 · 5d-10장). 사람이 쓰는 창 · 로그인과 섞이지 않게 새로 띄우고 쓴 뒤 지운다
export class BlankBrowsers {
  private readonly running = new Map<ChildProcess, string>();

  constructor(private readonly exe: () => string | null = browserExe) {}

  /** gone은 우리가 끄지 않았는데 꺼졌을 때 */
  async start(signal: AbortSignal, gone: () => void = () => {}): Promise<BlankBrowser> {
    signal.throwIfAborted();
    const exe = this.exe();
    if (!exe)
      throw new HandError('no_hand', '이 컴퓨터에 Chrome이나 Edge가 없어 화면을 열지 못해요');
    const dir = mkdtempSync(join(tmpdir(), 'moida-shot-'));
    // 리눅스의 관리자 계정에서는 Chrome이 스스로를 가두지 못해 켜지지 않는다
    const root = process.platform === 'linux' && process.getuid?.() === 0 ? ['--no-sandbox'] : [];
    const child = spawn(exe, [...FLAGS, ...root, `--user-data-dir=${dir}`, 'about:blank'], {
      stdio: 'ignore',
      windowsHide: true,
      detached: OWN_GROUP,
    });
    this.running.set(child, dir);
    let dead = false;
    const died = () => {
      dead = true;
    };
    child.on('error', died);
    child.on('exit', died);
    let wire: PageWire | null = null;
    const close = async () => {
      if (!this.running.delete(child)) return;
      await Promise.race([
        wire?.send('Browser.close').catch(() => {}),
        new Promise((r) => setTimeout(r, 2000)),
      ]);
      wire?.close();
      killTree(child, 'SIGKILL');
      await rm(dir, WIPE).catch((error: Error) =>
        console.warn(`허브: 화면용 임시 폴더를 지우지 못했어요 (${error.message})`),
      );
    };
    try {
      wire = await BlankBrowsers.wire(
        dir,
        () => dead,
        () => this.running.has(child) && gone(),
        signal,
      );
      return { wire, close };
    } catch (error) {
      await close();
      throw error;
    }
  }

  /** 앱이 꺼진다 */
  closeAll(): void {
    for (const [child, dir] of this.running) {
      killTree(child, 'SIGKILL');
      rmSync(dir, WIPE);
    }
    this.running.clear();
  }

  private static async wire(
    dir: string,
    dead: () => boolean,
    gone: () => void,
    signal: AbortSignal,
  ): Promise<PageWire> {
    const door = new ChromeDoor(dir);
    const until = Date.now() + OPEN_MS;
    while (Date.now() < until && !dead()) {
      signal.throwIfAborted();
      const address = await door.address();
      const wire = address && (await PageWire.open(address, 5000, gone, ANSWER_MS));
      if (wire) return wire;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new HandError('no_hand', '화면을 열 브라우저가 켜지지 않았어요');
  }
}
