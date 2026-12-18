import { stat } from 'node:fs/promises';
import type { Locator, Page } from 'playwright-core';
import { FilePaths } from '../files/file-paths';
import {
  type Condition,
  DANGEROUS_NAME,
  type HandDriver,
  HandError,
  type Verb,
  type VerbContext,
} from '../hands';
import { Permits } from '../permits';
import { BrowserSession } from './browser-session';
import { BrowserTree } from './browser-tree';

// 브라우저 손 (H2, docs/허브.md 10장). 공통 약속(tree · press · type · open · shot · key)과 브라우저 동작.
// 모델 없이 움직인다(L1). 대상은 지금 탭의 호스트(open은 가려는 주소의 호스트)이고 권한은 그 호스트로 본다.
// 비밀 칸에는 쓰지 않는다(secure). 위험한 이름의 단추 · 그런 폼의 Enter는 실행 중에 사람에게 묻는다

type Args = Readonly<Record<string, unknown>>;

/** tree 8KB · 보이는 글 8KB · 화면 96KB (결과는 서버에 128KB까지) */
const TREE_MAX = 8000;
const TEXT_MAX = 8000;
const SHOT_MAX = 96_000;
/** 앱 화면의 작은 그림 (일하는 중 · 확인) */
const THUMB_MAX = 48_000;

export class BrowserHand implements HandDriver {
  readonly name = 'browser' as const;
  readonly verbs: Readonly<Record<string, Verb>>;
  private readonly tree = new BrowserTree();
  private lastGlance = '';
  /** 이번 스크립트에서 일하는 탭을 앞으로 가져왔는가 (스크립트마다 한 번) */
  private fronted = false;

  constructor(
    private readonly session: BrowserSession,
    private readonly paths = new FilePaths(),
  ) {
    const here = () => this.session.host();
    const read = (run: (page: Page, args: Args) => Promise<unknown>): Verb => ({
      mode: 'read',
      target: here,
      confirm: () => false,
      run: (args, ctx) => this.act(ctx, (page) => run(page, args)),
    });
    const write = (run: (page: Page, args: Args, ctx: VerbContext) => Promise<unknown>): Verb => ({
      mode: 'write',
      target: here,
      confirm: () => false,
      run: (args, ctx) => this.act(ctx, (page) => run(page, args, ctx)),
    });
    this.verbs = {
      open: {
        mode: 'read',
        target: (args) =>
          typeof args.url === 'string' ? Permits.targetOf('browser', args.url) : null,
        confirm: () => false,
        run: (args, ctx) => this.act(ctx, (page) => this.open(page, args)),
      },
      tree: read(async (page, args) => {
        const within = typeof args.within === 'string' ? args.within : null;
        if (within)
          return { tree: (await page.locator(within).first().ariaSnapshot()).slice(0, TREE_MAX) };
        return { url: page.url(), tree: await this.tree.read(page, TREE_MAX) };
      }),
      read: read(async (page, args) => {
        const target =
          'ref' in args || 'role' in args || 'text' in args
            ? await this.tree.target(page, args)
            : page.locator('body');
        const text = await target.innerText();
        return { url: page.url(), text: text.slice(0, TEXT_MAX) };
      }),
      shot: read((page, args) => BrowserHand.shot(page, args.full === true)),
      tabs: read(async (page) => ({
        tabs: await Promise.all(
          this.session.pages().map(async (p, index) => ({
            index,
            url: p.url(),
            title: await p.title().catch(() => ''),
            current: p === page,
          })),
        ),
      })),
      tab: read(async (_page, args) => {
        const page = this.session.pages()[Number(args.index)];
        if (!page) throw new HandError('not_found', `${String(args.index)}번 탭이 없어요`);
        this.session.use(page);
        await page.bringToFront();
        return { url: page.url() };
      }),
      back: read(async (page) => {
        await page.goBack({ waitUntil: 'domcontentloaded' });
        return { url: page.url() };
      }),
      scroll: read(async (page, args) => {
        await page.mouse.wheel(0, typeof args.dy === 'number' ? args.dy : 600);
        return undefined;
      }),
      press: write(async (page, args, ctx) => {
        let target = await this.tree.target(page, args);
        const name = await BrowserTree.nameOf(target);
        if (DANGEROUS_NAME.test(name)) {
          const url = page.url();
          if (!(await ctx.ask(`"${name}" 누르기`)))
            throw new HandError('declined', `"${name}"를 거절했어요`);
          // 확인 뒤 다시 보기 (H3c): 사람이 본 그 단추가 아니면 누르지 않는다
          target = await this.tree.target(page, args);
          if (page.url() !== url || (await BrowserTree.nameOf(target)) !== name)
            throw new HandError('stale_target', `확인하는 사이 화면이 바뀌었어요 ("${name}")`);
        }
        const before = page.url();
        await target.click();
        await BrowserHand.settle(page, before);
        return { url: page.url() };
      }),
      type: write(async (page, args, ctx) => {
        if (typeof args.text !== 'string') throw new HandError('not_found', 'text가 없어요');
        const target = await this.tree.target(page, args);
        if (await BrowserTree.isSecret(target))
          throw new HandError('secure', '비밀 칸이에요. 그 컴퓨터에서 사람이 넣어야 해요');
        await target.fill(args.text);
        if (args.submit === true) await this.enter(page, target, ctx);
        return undefined;
      }),
      select: write(async (page, args) => {
        const target = await this.tree.target(page, args);
        const value = String(args.value ?? '');
        await target.selectOption([{ label: value }]).catch(() => target.selectOption(value));
        return undefined;
      }),
      upload: write(async (page, args, ctx) => {
        // 그 컴퓨터의 파일을 페이지의 파일 칸에 (H3). 파일은 files 손의 read 권한 · 범위 안이어야 한다
        const file = await this.paths.check(args.path, ctx, 'read', 'files');
        const target = await this.tree.target(page, args);
        await target.setInputFiles(file);
        return { url: page.url(), file: FilePaths.baseName(file) };
      }),
      download: write(async (page, args, ctx) => {
        // 누르면 내려받아지는 링크 · 단추를 눌러 to 폴더에 둔다 (H3b). to는 files 손의 쓰기 권한 · 범위 안
        const folder = await this.paths.check(args.to, ctx, 'write', 'files');
        if (!(await stat(folder).catch(() => null))?.isDirectory())
          throw new HandError('not_found', `to는 있는 폴더여야 해요: ${folder}`);
        const target = await this.tree.target(page, args);
        const name = await BrowserTree.nameOf(target);
        if (DANGEROUS_NAME.test(name) && !(await ctx.ask(`"${name}" 누르기`)))
          throw new HandError('declined', `"${name}"를 거절했어요`);
        const [file] = await Promise.all([
          page.waitForEvent('download', { timeout: 30_000 }),
          target.click(),
        ]);
        const base = file
          .suggestedFilename()
          .replace(/[/\\:*?"<>|\p{Cc}]/gu, '_')
          .slice(0, 200);
        const dest = await this.paths.check(
          `${folder}/${base || 'download'}`,
          ctx,
          'write',
          'files',
        );
        if (await stat(dest).catch(() => null)) {
          await file.cancel();
          throw new HandError('exists', `이미 있어요: ${dest}`);
        }
        await file.saveAs(dest);
        return { url: page.url(), path: dest, bytes: (await stat(dest)).size };
      }),
      key: write(async (page, args, ctx) => {
        const key = typeof args.key === 'string' ? args.key : '';
        if (!/^[A-Za-z0-9+]{1,40}$/.test(key))
          throw new HandError('not_found', `모르는 키예요: ${key}`);
        if (key === 'Enter') return this.enter(page, page.locator(':focus'), ctx);
        await page.keyboard.press(key);
        return undefined;
      }),
    };
  }

  async matches(cond: Condition): Promise<boolean> {
    const page = this.session.peek();
    if (!page || (cond.url === undefined && cond.text === undefined)) return false;
    if (cond.url !== undefined && !BrowserHand.urlLike(page.url(), cond.url)) return false;
    if (cond.text !== undefined) {
      const text = await page
        .locator('body')
        .innerText({ timeout: 2000 })
        .catch(() => '');
      if (!text.includes(cond.text)) return false;
    }
    return true;
  }

  async glance(signal: AbortSignal): Promise<string> {
    const page = this.session.peek();
    if (!page) return '브라우저를 아직 띄우지 않았어요';
    const tree = await BrowserSession.until(signal, this.tree.read(page, 3600)).catch(() => '');
    const head = `${page.url()} · ${await page.title().catch(() => '')}`;
    if (tree === this.lastGlance) return `${head}\n(지난번과 같은 화면)`;
    this.lastGlance = tree;
    return `${head}\n${tree}`;
  }

  /** 지금 탭의 보이는 부분, 질을 낮춰 가며 48KB 안으로. 띄운 창이 없으면 null */
  async thumb(): Promise<string | null> {
    const page = this.session.peek();
    if (!page) return null;
    for (const quality of [40, 25, 12]) {
      const image = await page
        .screenshot({ type: 'jpeg', quality, scale: 'css', timeout: 2000 })
        .catch(() => null);
      if (!image) return null;
      if (image.length <= THUMB_MAX) return `data:image/jpeg;base64,${image.toString('base64')}`;
    }
    return null;
  }

  settle(): void {
    this.session.release();
    this.lastGlance = '';
    this.fronted = false;
  }

  /** 범위를 지키며 지금 탭에서. Playwright의 시간 초과는 timeout으로 */
  private act<T>(ctx: VerbContext, work: (page: Page) => Promise<T>): Promise<T> {
    return this.session
      .guarded(
        (host) => ctx.allows(host),
        ctx.signal,
        async () => {
          const page = await this.session.page();
          if (!this.fronted) {
            // 사람이 보는 창이 일하는 탭을 따라오게. 스크립트의 첫 동작에서 한 번만
            this.fronted = true;
            await page.bringToFront().catch(() => undefined);
          }
          return work(page);
        },
      )
      .catch((error: Error) => {
        if (error instanceof HandError || ctx.signal.aborted) throw error;
        if (error.name === 'TimeoutError')
          throw new HandError('timeout', error.message.split('\n')[0] ?? '');
        throw error;
      });
  }

  private async open(page: Page, args: Args): Promise<unknown> {
    const url = typeof args.url === 'string' ? args.url : '';
    if (!/^https?:\/\//.test(url))
      throw new HandError('out_of_scope', 'http · https 주소만 열어요');
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    const login = (await page.locator('input[type=password]:visible').count()) > 0;
    return { url: page.url(), title: await page.title(), login };
  }

  /** Enter: 폼의 제출 단추가 위험한 이름이면 먼저 묻는다 */
  private async enter(page: Page, target: Locator, ctx: VerbContext): Promise<unknown> {
    const submits = await BrowserTree.formSubmits(target);
    const risky = submits.find((s) => DANGEROUS_NAME.test(s));
    if (risky) {
      const url = page.url();
      if (!(await ctx.ask(`"${risky}" 제출`)))
        throw new HandError('declined', `"${risky}" 제출을 거절했어요`);
      // 확인 뒤 다시 보기 (H3c): 같은 페이지 · 같은 제출 단추일 때만 Enter
      if (page.url() !== url || !(await BrowserTree.formSubmits(target)).includes(risky))
        throw new HandError('stale_target', `확인하는 사이 화면이 바뀌었어요 ("${risky}")`);
    }
    const before = page.url();
    await page.keyboard.press('Enter');
    await BrowserHand.settle(page, before);
    return { url: page.url() };
  }

  /** 누른 뒤: 주소가 1초 안에 바뀌면 그 문서가 올 때까지 (아니면 그대로) */
  private static async settle(page: Page, before: string): Promise<void> {
    await page
      .waitForURL((u) => u.toString() !== before, { timeout: 1000, waitUntil: 'commit' })
      .catch(() => {});
    await page.waitForLoadState('domcontentloaded', { timeout: 3000 }).catch(() => {});
  }

  /** 주소 조건: *가 있으면 무늬, 없으면 앞부분 */
  private static urlLike(url: string, want: string): boolean {
    if (!want.includes('*')) return url.startsWith(want);
    const pattern = want
      .split('*')
      .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*');
    return new RegExp(`^${pattern}$`).test(url);
  }

  /** JPEG, 96KB 안으로 (질을 낮춰 가며, 그래도 크면 보이는 부분만) */
  private static async shot(page: Page, full: boolean): Promise<unknown> {
    for (const [quality, whole] of [
      [60, full],
      [35, full],
      [25, false],
    ] as const) {
      const image = await page.screenshot({ type: 'jpeg', quality, fullPage: whole, scale: 'css' });
      if (image.length <= SHOT_MAX)
        return { url: page.url(), type: 'image/jpeg', image: image.toString('base64') };
    }
    return { url: page.url(), note: '화면이 너무 커서 싣지 못했어요' };
  }
}
