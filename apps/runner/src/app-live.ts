import { resolve } from 'node:path';
import type { Job } from './job';
import type { LiveSnapshot } from './live-draft';
import type { Redactor } from './redactor';
import type { Spent } from './spent';

/** 앱에 한 줄 보내는 길 (표준 출력) */
export type AppLiveWrite = (line: string) => void;

/** ready: 준비가 끝남 · work: 하는 중 · waiting: 승인이나 나눈 일을 기다림 · gone: 돌려줬거나 멈춤 */
export type AppLiveState = 'ready' | 'work' | 'waiting' | 'done' | 'failed' | 'gone';

// 앱의 따라다니는 O.D(V2, docs/허브.md 5p장)에 지금 하는 일과 생각 한 줄을 알린다. Moida 앱 안의 러너만 쓴다.
//   live {"taskId","chatId","title","doing","thought","text","state"}. text는 쓰는 중인 답의 끝 1500자 (대화의 회차만)
// 일하는 폴더가 있는 일이면 dir(그 폴더)과 files(그 사이 AI의 편집 도구가 고친 파일)도 싣는다 (5p-6). 이 컴퓨터의 앱까지만 간다
// 서버에 보내는 실시간 보기(run_live)와 같은 글에서 뽑고, 일마다 1초에 한 줄을 넘지 않는다. AI를 더 부르지 않는다.
// 생각은 마지막 문장만 80자까지. 토큰은 이미 지운 글을 받는다 (LiveDraft.snapshot)
export class AppLive {
  static readonly EVERY_MS = 300;
  static readonly THOUGHT_MAX = 80;
  static readonly TEXT_MAX = 1_500;
  static readonly FILES_MAX = 20;
  private static readonly DOING_MAX = 80;
  private static readonly TITLE_MAX = 60;

  private lastAt = 0;
  private timer: NodeJS.Timeout | null = null;
  private last = '';
  private ended = false;
  /** 아직 알리지 않은 고친 파일 */
  private readonly files = new Set<string>();
  private readonly began = Date.now();

  constructor(
    private readonly job: Pick<Job, 'taskId' | 'title' | 'chat' | 'workDir'>,
    private readonly redactor: Redactor,
    private readonly write: AppLiveWrite,
  ) {}

  /** 준비가 끝났다: 거기까지 걸린 시간만 알린다 */
  static ready(job: Pick<Job, 'taskId' | 'chat'>, spent: Spent, write: AppLiveWrite): void {
    const { taskId, chat } = job;
    write(
      `live ${JSON.stringify({ taskId, chatId: chat?.chatId ?? null, state: 'ready', spent })}\n`,
    );
  }

  /** AI의 편집 도구가 파일을 고쳤다. 알릴 것이 생겼으면 true */
  edited(paths: readonly string[]): boolean {
    const dir = this.job.workDir;
    if (!dir) return false;
    for (const path of paths) this.files.add(resolve(dir, path));
    return paths.length > 0;
  }

  /** 바뀌었다. 모습은 보낼 때 한 번만 만든다 */
  changed(look: () => LiveSnapshot): void {
    if (this.ended || this.timer) return;
    const wait = Math.max(0, this.lastAt + AppLive.EVERY_MS - Date.now());
    this.timer = setTimeout(() => {
      this.timer = null;
      this.lastAt = Date.now();
      const now = look();
      const text = this.job.chat ? now.text.slice(-AppLive.TEXT_MAX) : '';
      this.say('work', now.doing, AppLive.lastThought(now.thinking), text);
    }, wait);
    this.timer.unref?.();
  }

  /** 끝: 한 번만 보낸다. text는 답이나 오류의 첫 줄 */
  end(state: Exclude<AppLiveState, 'work'>, text = ''): void {
    if (this.ended) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.ended = true;
    this.say(state, AppLive.firstLine(text), '', '', { moda: Date.now() - this.began });
  }

  private say(state: AppLiveState, doing: string, thought: string, text = '', spent?: Spent): void {
    const line = `live ${JSON.stringify({
      taskId: this.job.taskId,
      chatId: this.job.chat?.chatId ?? null,
      title: AppLive.cut(this.redactor.clean(this.job.title), AppLive.TITLE_MAX),
      doing: AppLive.cut(this.redactor.clean(doing), AppLive.DOING_MAX),
      thought,
      text,
      state,
      spent,
      ...this.takeFiles(),
    })}\n`;
    if (line === this.last) return;
    this.last = line;
    this.write(line);
  }

  private takeFiles(): { dir: string; files?: string[] } | null {
    const dir = this.job.workDir;
    if (!dir) return null;
    const files = [...this.files].slice(-AppLive.FILES_MAX);
    this.files.clear();
    return files.length > 0 ? { dir, files } : { dir };
  }

  /** 생각의 마지막으로 끝난 문장. 아직 한 문장도 끝나지 않았으면 쓰는 중인 글 */
  static lastThought(thinking: string): string {
    const text = thinking.slice(-1_000).replace(/\s+/g, ' ').trim();
    const parts = text.split(/(?<=[.!?。])\s+/);
    const said = parts.filter((p) => /[.!?。]$/.test(p));
    return AppLive.cut(said.at(-1) ?? text, AppLive.THOUGHT_MAX);
  }

  /** 글의 첫 줄에서 md 표시를 뺀 것 */
  private static firstLine(text: string): string {
    const line = text.split('\n').find((l) => /[\p{L}\p{N}]/u.test(l)) ?? '';
    return line.replace(/^[\s#>*-]+/, '').replace(/[*`_]{1,3}/g, '');
  }

  private static cut(text: string, max: number): string {
    const chars = [...text.replace(/\s+/g, ' ').trim()];
    return chars.length <= max ? chars.join('') : `${chars.slice(0, max - 1).join('')}…`;
  }
}
