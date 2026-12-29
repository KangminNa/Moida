import { connect } from 'node:net';
import { HandError, type VerbContext } from '../hands';
import type { SecretMask } from '../secret-mask';
import type { ShellProcs } from '../shell/shell-procs';
import type { ShotSender } from '../transfers';
import type { PageCamera } from './page-camera';
import { pageUrl, servedAt } from './shot-address';
import type { KeptShot, ShotBook, ShotPages, ShotSide } from './shot-book';
import type { Photo } from './shot-page';

type Args = Readonly<Record<string, unknown>>;

/** 앱 화면의 "화면" 탭. 사진은 고른 페이지의 것만 싣는다 */
export interface ShotsView {
  readonly chatId: string;
  readonly paths: readonly string[];
  readonly path: string | null;
  /** 개발 서버가 아직 켜져 있으면 그 페이지의 주소 */
  readonly url: string | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly shots: readonly KeptShot[];
}

/** 후보를 견줄 때 보이는 고친 뒤의 화면: 가장 좁은 폭의 사진과 폭마다 본 문제 */
export interface AfterScreen {
  readonly path: string;
  readonly image: string;
  readonly sizes: readonly Pick<KeptShot, 'width' | 'wide' | 'status' | 'errors'>[];
}

interface Target {
  readonly procId: string;
  readonly origin: string;
  readonly path: string;
  readonly side: ShotSide;
  readonly scriptId: string;
}

/** 개발 서버가 주소를 내고 듣기 시작할 때까지 */
const READY_MS = 40_000;
const AGAIN_MS = 90_000;
const NOTE_MAX = 120;
const PATH_MAX = 300;
/** 도구가 가져갈 때까지 들고 있는 스크립트 수 */
const HELD = 10;

// 코드 작업의 화면 확인 (docs/허브.md 5d-3장): 작업이 켠 개발 서버의 페이지를 고치기 전과 뒤에 찍어
// Moda에게 보이고, 앱의 "화면" 탭과 서버(웹의 대화)에 남긴다
export class PageShots {
  private readonly held = new Map<string, readonly Photo[]>();
  /** 앱 화면이 보고 있는 작업과 페이지 */
  private seen: { readonly chatId: string; readonly path: string | null } | null = null;
  private readonly busy = new Set<string>();
  private error: string | null = null;

  constructor(
    private readonly procs: Pick<ShellProcs, 'said' | 'cwdOf'>,
    private readonly camera: Pick<PageCamera, 'shoot'>,
    private readonly book: ShotBook,
    private readonly sender: ShotSender,
    private readonly mask: SecretMask,
    private readonly show: (view: ShotsView) => void,
  ) {}

  /** shell.shot { proc_id, path?, when?, note?, port? } */
  async take(args: Args, ctx: VerbContext): Promise<unknown> {
    const side = args.when ?? 'after';
    if (side !== 'before' && side !== 'after')
      throw new HandError('not_found', 'when은 before(고치기 전)나 after(고친 뒤)예요');
    const path = typeof args.path === 'string' ? args.path.trim() : '/';
    if (path.length > PATH_MAX) throw new HandError('not_found', '경로가 너무 길어요');
    const procId = String(args.proc_id);
    const { origin, others } = await this.ready(procId, args.port, ctx.signal);
    const target: Target = { procId, origin, path, side, scriptId: ctx.scriptId };
    const photos = await this.camera.shoot(pageUrl(origin, path).href, ctx.signal);
    this.hold(ctx.scriptId, photos);
    const said = typeof args.note === 'string' ? this.mask.hide(args.note.trim()) : '';
    const note = said.slice(0, NOTE_MAX);
    const web = await this.keep(ctx.chat ?? '', target, photos, side === 'after' ? note : '');
    return {
      url: pageUrl(origin, path).href,
      when: side,
      photos: photos.map((p) => ({ ...this.clean(p), jpeg: undefined })),
      /** 웹의 대화에도 보이는가 */
      web,
      ...(others.length ? { others } : {}),
    };
  }

  /** 개발 서버를 켠 폴더. 없는 명령이면 null */
  folderOf(procId: string): string | null {
    return this.procs.cwdOf(procId);
  }

  /** 방금 그 스크립트가 찍은 사진. 한 번만 준다 */
  taken(scriptId: string): readonly Photo[] {
    const photos = this.held.get(scriptId) ?? [];
    this.held.delete(scriptId);
    return photos;
  }

  /** 그 작업 · 후보가 마지막으로 찍은 페이지의 고친 뒤 */
  after(id: string): AfterScreen | null {
    const shots = this.book.read(id)?.shots.filter((s) => s.side === 'after') ?? [];
    const path = shots.at(-1)?.path;
    const page = shots.filter((s) => s.path === path).sort((a, b) => a.width - b.width);
    if (!page[0]) return null;
    const sizes = page.map(({ width, wide, status, errors }) => ({ width, wide, status, errors }));
    return { path: page[0].path, image: page[0].image, sizes };
  }

  /** 앱 화면이 이 작업의 사진을 본다 */
  look(chatId: string, path: string | null): void {
    this.seen = { chatId, path };
    this.error = null;
    this.tell();
  }

  /** 사람이 누른 다시 찍기 */
  async again(chatId: string, path: string): Promise<void> {
    const pages = this.book.read(chatId);
    if (!pages || this.busy.has(chatId)) return;
    this.seen = { chatId, path };
    this.error = null;
    this.busy.add(chatId);
    this.tell();
    try {
      const { procId, scriptId } = pages;
      const signal = AbortSignal.timeout(AGAIN_MS);
      const { origin } = await this.ready(procId, Number(new URL(pages.origin).port), signal);
      const photos = await this.camera.shoot(pageUrl(origin, path).href, signal);
      await this.keep(chatId, { procId, origin, path, side: 'after', scriptId }, photos, '');
    } catch (error) {
      this.error = error instanceof HandError ? error.message : '찍지 못했어요';
      if (!(error instanceof HandError)) console.warn(`허브: 다시 찍지 못했어요 (${error})`);
    } finally {
      this.busy.delete(chatId);
      this.tell();
    }
  }

  /** 도는 명령이 바뀌었다: 서버가 꺼졌으면 다시 찍기 · 열기를 막는다 */
  changed(): void {
    if (this.seen) this.tell();
  }

  private tell(): void {
    if (!this.seen) return;
    const { chatId } = this.seen;
    const pages = this.book.read(chatId);
    const paths = [...new Set(pages?.shots.map((s) => s.path))];
    const path = paths.find((p) => p === this.seen?.path) ?? paths.at(-1) ?? null;
    const live = pages !== null && this.procs.said(pages.procId) !== null;
    this.show({
      chatId,
      paths,
      path,
      url: live && path !== null ? pageUrl(pages.origin, path).href : null,
      busy: this.busy.has(chatId),
      error: this.error,
      shots: pages?.shots.filter((s) => s.path === path) ?? [],
    });
  }

  /** 앱과 서버에 남긴다. 서버가 받았으면 true (옛 서버 · 끊김이면 앱에만) */
  private async keep(
    chat: string,
    { path, side, ...from }: Target,
    photos: readonly Photo[],
    note: string,
  ): Promise<boolean> {
    const at = new Date().toISOString();
    const sent = await Promise.all(
      photos.map((p) => {
        const { jpeg, errors, ...facts } = p;
        const about = { ...facts, errors: errors.length, path, side, note: note || null };
        return this.sender.shot(from.scriptId, about, jpeg).catch((error: Error) => {
          console.warn(`허브: 화면 사진을 서버에 올리지 못했어요 (${error.message})`);
          return null;
        });
      }),
    );
    // 같은 대화를 여럿이 하면 후보마다 따로 둔다
    const known = sent.find((s) => s);
    const chatId = known?.rivalId ?? known?.chatId ?? chat;
    if (note) this.book.note(chatId, path, note);
    const kept = photos.map(({ jpeg, ...p }) => ({
      ...this.clean(p),
      path,
      side,
      at,
      note: null,
      image: jpeg.toString('base64'),
    }));
    this.book.add(chatId, from satisfies Omit<ShotPages, 'shots'>, kept);
    if (this.seen?.chatId === chatId) {
      this.seen = { chatId, path };
      this.tell();
    }
    return sent.every((s) => s !== null);
  }

  private clean<T extends { readonly errors: readonly string[] }>(p: T): T {
    return { ...p, errors: p.errors.map((e) => this.mask.hide(e)) };
  }

  private hold(scriptId: string, photos: readonly Photo[]): void {
    this.held.set(scriptId, photos);
    const oldest = this.held.keys().next().value;
    if (this.held.size > HELD && oldest !== undefined) this.held.delete(oldest);
  }

  /** 그 명령이 출력한 주소가 답할 때까지 */
  private async ready(
    procId: string,
    port: unknown,
    signal: AbortSignal,
  ): Promise<{ origin: string; others: string[] }> {
    const until = Date.now() + READY_MS;
    let found: string[] = [];
    while (Date.now() < until) {
      signal.throwIfAborted();
      const said = this.procs.said(procId);
      if (said === null)
        throw new HandError('no_proc', '개발 서버가 꺼져 있어요. shell.start로 다시 켜요');
      found = servedAt(said);
      const origin =
        typeof port === 'number' && port > 0 ? found.find((o) => portOf(o) === port) : found[0];
      if (origin && (await listens(origin)))
        return { origin, others: found.filter((o) => o !== origin) };
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new HandError(
      'timeout',
      found.length
        ? `개발 서버가 답하지 않아요 (${found.join(' · ')})`
        : '개발 서버의 출력에 이 컴퓨터의 주소(http://localhost:포트)가 없어요. shell.peek으로 봐요',
    );
  }
}

const portOf = (origin: string): number => {
  const at = new URL(origin);
  return Number(at.port) || (at.protocol === 'https:' ? 443 : 80);
};

function listens(origin: string): Promise<boolean> {
  return new Promise((resolve) => {
    const host = new URL(origin).hostname.replace(/^\[|\]$/g, '');
    const socket = connect({ port: portOf(origin), host, autoSelectFamily: true });
    const end = (ok: boolean) => {
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(1000, () => end(false));
    socket.once('connect', () => end(true));
    socket.once('error', () => end(false));
  });
}
