import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Tool } from '@moida/transcript';
import { type HubLogin, LoginError } from '../hub-login';
import type { ShareLast } from './context-maker';
import type { HookFiles } from './hook-files';
import type { BookView, ShareBook, ShareMark } from './share-book';
import type { ShareWindow } from './share-window';
import type { ToolHook } from './tool-hook';
import type { ToolMcp } from './tool-mcp';

/** 앱 세션 탭의 "지난 세션 붙이기" (core → 앱 share) */
export interface ShareView {
  readonly on: boolean;
  readonly tools: readonly Tool[];
  /** 켜려고 했지만 이 컴퓨터에서 쓴 적이 없는 도구 */
  readonly missing: readonly Tool[];
  /** 지난 세션 찾기 MCP가 들어 있는 도구 (F2) */
  readonly past: readonly Tool[];
  /** 브라우저의 승인을 기다리는 중 */
  readonly waiting: boolean;
  /** 막 실패한 까닭 한 줄 */
  readonly error: string | null;
  readonly last: ShareLast | null;
  /** 붙인 것의 기록 (F3) */
  readonly book: BookView;
}

export interface ShareParts {
  /** 지난 세션 읽기(memory) 기기의 로그인 (~/.moida/share.json) */
  readonly login: Pick<HubLogin, 'login' | 'read' | 'token' | 'forget'>;
  readonly hooks: readonly Pick<ToolHook, 'tool' | 'has' | 'install' | 'remove'>[];
  readonly mcps: readonly Pick<ToolMcp, 'tool' | 'has' | 'install' | 'remove'>[];
  /** 이 컴퓨터에서 쓴 적이 있는 도구인가 */
  readonly used: (tool: Tool) => boolean;
  /** 훅 · MCP가 부르는 실행 파일 */
  readonly files: readonly Pick<HookFiles, 'write' | 'remove'>[];
  readonly window: Pick<ShareWindow, 'open' | 'close'>;
  readonly book: Pick<ShareBook, 'add' | 'refresh' | 'mark' | 'clear' | 'view'>;
  readonly changed: (view: ShareView) => void;
}

/**
 * 지난 세션 붙이기 (F1, docs/세션.md 11장): 스위치 하나가 다 한다.
 *   켜기: 승인 화면 한 번(지난 세션 읽기만 하는 기기) → 훅 파일 → 고른 도구의 설정에 훅 → 창구 열기
 *         → 도구의 명령으로 지난 세션 찾기 MCP (F2, 뒤에서)
 *   끄기: 우리 훅 · MCP만 빼고 창구를 닫는다. 승인은 남겨 다시 켤 때 묻지 않는다. 로그아웃하면 승인도 지운다
 * 기본은 꺼짐이고 앱에서 사람이 누를 때만 바뀐다 (서버 · 웹 · Moda에는 길이 없다)
 */
export class SessionShare {
  static readonly TOOLS: readonly Tool[] = ['claude_code', 'codex'];
  private tools: readonly Tool[];
  private missing: readonly Tool[] = [];
  private site: string | null = null;
  private device = '';
  private waiting = false;
  private error: string | null = null;
  private last: ShareLast | null = null;
  /** MCP 넣고 빼기는 도구의 명령이라 차례로 */
  private tuning: Promise<void> = Promise.resolve();

  constructor(
    private readonly file: string,
    private readonly parts: ShareParts,
  ) {
    this.tools = this.read();
  }

  /** 서버에 붙었을 때: 켜 둔 것을 잇는다. 사람이 훅을 손으로 뺀 도구는 다시 넣지 않고 끈 것으로 본다 */
  attach(site: string, device: string): void {
    this.site = site;
    this.device = device;
    this.error = null;
    if (this.tools.length > 0) {
      const kept = this.approved()
        ? this.parts.hooks.filter((h) => this.tools.includes(h.tool) && h.has()).map((h) => h.tool)
        : [];
      this.apply(kept);
    }
    // 꺼 둔 도구에 남은 것(끄는 중에 앱이 닫혔다)도 여기서 뺀다
    void this.tune();
    this.changed();
    this.reload();
  }

  /** 앱에서 켜기 · 끄기 · 도구 고르기. 처음 켜면 브라우저의 승인을 기다린다 */
  async set(tools: readonly Tool[]): Promise<void> {
    const site = this.site;
    if (!site || this.waiting) return;
    this.error = null;
    if (tools.length > 0 && !this.approved()) {
      this.waiting = true;
      this.changed();
      try {
        await this.parts.login.login(site, `${this.device} · 지난 세션`, () => {});
      } catch (error) {
        this.error = (error as Error).message;
        return;
      } finally {
        this.waiting = false;
        this.changed();
      }
      // 기다리는 동안 로그아웃했거나 다른 서버로 옮겼다
      if (this.site !== site) return;
    }
    const before = this.tools;
    this.apply(tools);
    this.missing = tools.filter((t) => !this.parts.used(t));
    this.changed();
    this.reload();
    await this.tune(this.tools.filter((t) => !before.includes(t)));
  }

  /** 새로 켠 도구에 찾기 MCP를 넣고 끈 도구에서 뺀다. 켜 둔 도구에서 사람이 손으로 뺀 것은 다시 넣지 않는다 */
  private tune(added: readonly Tool[] = []): Promise<void> {
    this.tuning = this.tuning.then(async () => {
      for (const mcp of this.parts.mcps) {
        try {
          if (!this.tools.includes(mcp.tool)) await mcp.remove();
          else if (added.includes(mcp.tool)) await mcp.install();
        } catch (error) {
          this.error ??= (error as Error).message;
        }
      }
      this.changed();
    });
    return this.tuning;
  }

  /** 앱을 끌 때: 훅은 두고 창구만 닫는다 (훅은 앱이 없으면 조용히 끝난다) */
  halt(): void {
    this.parts.window.close();
  }

  /** 로그아웃: 훅 · 승인을 모두 지운다 */
  forget(): void {
    if (this.tools.length > 0) {
      this.apply([]);
      void this.tune();
    }
    this.parts.login.forget();
    this.parts.book.clear();
    this.site = null;
    this.last = null;
    this.changed();
  }

  /** 지난 세션을 읽을 토큰. 서버에서 승인을 지웠으면 다음에 켤 때 다시 묻는다 */
  async token(): Promise<string> {
    try {
      return await this.parts.login.token();
    } catch (error) {
      if (error instanceof LoginError) {
        this.parts.login.forget();
        this.apply([]);
        void this.tune();
        this.error = '승인이 끝났어요. 다시 켜 주세요';
        this.changed();
      }
      throw error;
    }
  }

  has(tool: Tool): boolean {
    return this.site !== null && this.tools.includes(tool);
  }

  note(last: ShareLast): void {
    this.last = last;
    this.parts.book.add(last);
    this.changed();
    if (last.result === 'attached') this.reload();
  }

  /** 붙인 회차를 사람이 고친다 (F3): 안 맞음 · 다시 보내지 않기 */
  async mark(at: ShareMark): Promise<void> {
    if (this.tools.length === 0) return;
    await this.parts.book.mark(at);
    this.changed();
  }

  /** 켜 둔 동안만 서버의 목록을 읽는다. 기다리지 않는다 */
  private reload(): void {
    if (this.tools.length > 0) void this.parts.book.refresh().then(() => this.changed());
  }

  view(): ShareView {
    return {
      on: this.tools.length > 0,
      tools: this.tools,
      missing: this.missing,
      past: this.parts.mcps.filter((m) => this.has(m.tool) && m.has()).map((m) => m.tool),
      waiting: this.waiting,
      error: this.error,
      last: this.last,
      book: this.parts.book.view(),
    };
  }

  /** 이 서버의 승인이 있는가 */
  private approved(): boolean {
    return this.site !== null && this.parts.login.read()?.site === new URL(this.site).origin;
  }

  /** 고른 도구에는 훅을 넣고 나머지와 쓴 적이 없는 도구에서는 뺀다. 하나가 실패해도 나머지는 하고, 된 것만 켠 것으로 적는다 */
  private apply(picked: readonly Tool[]): void {
    const want = picked.filter((t) => this.parts.used(t));
    const { hooks, files, window } = this.parts;
    const on: Tool[] = [];
    const attempt = (work: () => void): boolean => {
      try {
        work();
        return true;
      } catch (error) {
        this.error ??= (error as Error).message;
        return false;
      }
    };
    const ready = want.length > 0 && files.every((f) => attempt(() => f.write()));
    for (const hook of hooks) {
      if (ready && want.includes(hook.tool)) {
        if (attempt(() => hook.install())) on.push(hook.tool);
      } else attempt(() => hook.remove());
    }
    this.tools = on;
    if (on.length === 0) {
      window.close();
      for (const f of files) attempt(() => f.remove());
    } else
      window.open().catch((error: Error) => {
        this.error = `창구를 열지 못했어요: ${error.message}`;
        this.changed();
      });
    attempt(() => this.write());
  }

  private changed(): void {
    this.parts.changed(this.view());
  }

  private read(): readonly Tool[] {
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf8')) as { tools?: unknown };
      const tools = raw.tools;
      return Array.isArray(tools) ? SessionShare.TOOLS.filter((t) => tools.includes(t)) : [];
    } catch {
      return [];
    }
  }

  private write(): void {
    if (this.tools.length === 0) {
      rmSync(this.file, { force: true });
      return;
    }
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileSync(`${this.file}.tmp`, JSON.stringify({ tools: this.tools }), { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
  }
}
