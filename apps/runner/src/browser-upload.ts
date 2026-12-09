import { readFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { pause } from './backoff';
import { BrowserPages, type BrowserTab, type ButtonRef, PressResult } from './browser-page';
import type { DevToolsSession } from './browser-tabs';
import { ButtonFinder } from './button-finder';
import { FrameScopes, type FrameTarget } from './frame-scopes';

/** 승인된 파일 넣기 하나 (browser_click_next의 click에 files가 있을 때) */
export type ApprovedUpload = {
  tabId: string;
  pageUrl: string;
  button: ButtonRef;
  fingerprint: string;
};

// 승인 뒤 파일 올리기의 브라우저 쪽 (2026-11-30, 원칙 7). AI는 쓰지 않는다: 러너가 믿는 CDP 연결로 직접 한다.
// 승인된 클릭처럼 같은 탭 · 같은 주소 · 같은 지문인지 다시 보고, 같을 때만 그 칸에 승인된 파일만 넣는다. 다르면 넣지 않는다 (changed).
//   · 칸이 <input type=file>이면 그 칸에 바로 (숨긴 칸이어도)
//   · 아니면(사진 단추처럼 파일 고르기 창을 띄우는 것) 파일 고르기 창을 가로채고(Page.setInterceptFileChooserDialog) 그 단추를
//     실제 마우스로 누른 뒤, 뜬 창의 칸(fileChooserOpened의 backendNodeId)에 넣는다. 창이 뜨지 않으면 넣지 않는다
// 넣기는 경로가 아니라 내용이다 (2026-12-09, 공유 볼륨을 없앰): 서버 브라우저는 다른 컨테이너라 러너의 경로를 열 수 없다.
// 러너가 파일을 읽어 CDP로 실어 보내고, 페이지 안에서 File을 만들어 칸의 files에 넣은 뒤 input · change를 낸다
// (Playwright가 원격 브라우저에 setInputFiles 하는 방식과 같다). 파일 하나씩 보내 CDP 메시지가 커지지 않게 한다
// 넣은 뒤 잠깐(그림 미리 보기 · 올리기 시작) 기다려 화면을 남긴다. 사이트의 다음 단계(본문 · 게시)는 AI가 이어서 하고,
// 마지막 버튼은 따로 승인을 받는다
export class BrowserUploads {
  /** 파일 고르기 창이 뜨기를 기다리는 시간 */
  static readonly CHOOSER_MS = 5_000;
  /** 넣은 뒤 사이트가 그림을 받기 시작할 시간 */
  static readonly SETTLE_MS = 1_500;

  constructor(private readonly pages: BrowserPages) {}

  /** 넣지 못함 (파일이 없음 등): 사이트에 아무것도 하지 않는다 */
  missing(reason: string): PressResult {
    return new PressResult('changed', reason, null, null);
  }

  async put(
    held: ApprovedUpload,
    paths: readonly string[],
    signal: AbortSignal,
  ): Promise<PressResult> {
    const changed = (reason: string, image: string | null = null, url: string | null = null) =>
      new PressResult('changed', reason, url, image);
    let tab: BrowserTab | undefined;
    let targets: FrameTarget[];
    try {
      tab = (await this.pages.tabs(signal)).find((t) => t.id === held.tabId);
      targets = await this.pages.frameTargets(signal);
    } catch (error) {
      return changed(`브라우저에 닿지 못해 넣지 않았어요 (${(error as Error).message})`);
    }
    if (!tab) return changed('탭이 닫혔어요');
    try {
      return await this.pages.on(tab, signal, async (s) => {
        await s.send('Page.bringToFront');
        const url = await BrowserPages.locationOf(s);
        const snap = async () => BrowserPages.capture(s).catch(() => null);
        if (BrowserPages.withoutHash(url) !== BrowserPages.withoutHash(held.pageUrl))
          return changed('주소가 달라요', await snap(), url);
        // iframe 안의 칸이면 넣기 · 파일 고르기 가로채기는 그 프레임의 연결로, 누르기는 탭의 연결로 (2026-11-30)
        const scopes = await FrameScopes.open(s, targets, signal);
        try {
          const hits = await ButtonFinder.candidates(scopes, held.button);
          if (hits.length === 0) return changed('파일 칸이 없어요', await snap(), url);
          const hit = hits.find(
            (h) =>
              BrowserPages.fingerprint(url, held.button, h.found, h.scope) === held.fingerprint,
          );
          if (hit?.found.node === undefined) return changed('파일 칸이 달라요', await snap(), url);
          const { found, scope } = hit;
          const first = found.node;
          if (ButtonFinder.fileInput(found) && first !== undefined) {
            // 찾은 뒤 페이지가 칸을 다시 그리면 그 노드가 사라진다 ("Could not find node with given id"):
            // 한 번만 다시 찾아(같은 지문일 때만) 넣는다
            const put = (node: number) => BrowserUploads.fill(scope.session, node, paths);
            await put(first).catch(async () => {
              const again = (await ButtonFinder.candidates(scopes, held.button)).find(
                (h) =>
                  h.scope === scope &&
                  BrowserPages.fingerprint(url, held.button, h.found, h.scope) === held.fingerprint,
              );
              if (again?.found.node === undefined) throw new Error('파일 칸이 사라졌어요');
              await put(again.found.node);
            });
          } else {
            const problem = ButtonFinder.unusable(found);
            if (problem) return changed(problem, await snap(), url);
            const chose = await BrowserUploads.choose(
              scope.session,
              s,
              found.center,
              paths,
              signal,
            );
            if (!chose) return changed('파일 고르기 창이 뜨지 않았어요', await snap(), url);
          }
        } finally {
          scopes.close();
        }
        await pause(BrowserUploads.SETTLE_MS, signal);
        const image = await snap();
        return new PressResult('clicked', image ? null : '결과 화면 없음', url, image);
      });
    } catch (error) {
      return changed(`브라우저에 닿지 못해 넣지 않았어요 (${(error as Error).message})`);
    }
  }

  /** 단추를 눌러 뜬 파일 고르기 창에 파일을 넣는다. 창이 뜨지 않으면 false */
  private static async choose(
    /** 칸이 든 프레임의 연결 (파일 고르기 창은 그 프레임에서 뜬다) */
    s: DevToolsSession,
    /** 탭의 연결 (마우스는 탭 화면 기준 자리로) */
    page: DevToolsSession,
    at: { x: number; y: number },
    paths: readonly string[],
    signal: AbortSignal,
  ): Promise<boolean> {
    await s.send('Page.enable');
    await s.send('Page.setInterceptFileChooserDialog', { enabled: true });
    try {
      const opened = new Promise<number | null>((done) => {
        s.on('Page.fileChooserOpened', (p) =>
          done(typeof p.backendNodeId === 'number' ? p.backendNodeId : null),
        );
        void pause(BrowserUploads.CHOOSER_MS, signal).then(() => done(null));
      });
      await BrowserPages.click(page, at);
      const node = await opened;
      if (node === null) return false;
      await BrowserUploads.fill(s, node, paths);
      return true;
    } finally {
      await s.send('Page.setInterceptFileChooserDialog', { enabled: false }).catch(() => undefined);
    }
  }

  /** 파일 이름의 끝으로 정하는 형식 (UploadFiles가 받는 형식만, 나머지는 모름) */
  private static readonly TYPES: Readonly<Record<string, string>> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.pdf': 'application/pdf',
    '.txt': 'text/plain',
    '.md': 'text/markdown',
    '.csv': 'text/csv',
  };

  /** 페이지 안에서 부르는 함수: 파일 하나를 칸에 쌓고, 마지막(done)이면 칸의 files로 넣고 input · change를 낸다 */
  private static readonly ADD = `function (name, type, data, modified, done) {
    const key = Symbol.for('moida.upload');
    const list = this[key] || (this[key] = []);
    if (name !== null) {
      const raw = atob(data);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      list.push(new File([bytes], name, { type, lastModified: modified }));
    }
    if (!done) return;
    delete this[key];
    const box = new DataTransfer();
    for (const file of list) box.items.add(file);
    this.files = box.files;
    this.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    this.dispatchEvent(new Event('change', { bubbles: true }));
  }`;

  /** 러너의 파일들을 칸(backendNodeId)에 내용으로 넣는다. 칸이 사라졌으면 던진다 */
  private static async fill(
    s: DevToolsSession,
    backendNodeId: number,
    paths: readonly string[],
  ): Promise<void> {
    const resolved = await s.send('DOM.resolveNode', { backendNodeId });
    const objectId = (resolved.object as { objectId?: string } | undefined)?.objectId;
    if (!objectId) throw new Error('파일 칸이 사라졌어요');
    const call = async (args: readonly unknown[]) => {
      const r = await s.send('Runtime.callFunctionOn', {
        objectId,
        functionDeclaration: BrowserUploads.ADD,
        arguments: args.map((value) => ({ value })),
      });
      if (r.exceptionDetails) throw new Error('파일을 칸에 넣지 못했어요');
    };
    try {
      for (const path of paths) {
        const [data, info] = await Promise.all([readFile(path), stat(path)]);
        const type = BrowserUploads.TYPES[extname(path).toLowerCase()] ?? '';
        await call([basename(path), type, data.toString('base64'), info.mtimeMs, false]);
      }
      await call([null, '', '', 0, true]);
    } finally {
      await s.send('Runtime.releaseObject', { objectId }).catch(() => undefined);
    }
  }
}
