import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Tool } from '@moida/transcript';
import type { HookFiles } from '../share/hook-files';
import type { LocalWindow } from '../share/local-window';
import type { ToolHook } from '../share/tool-hook';
import type { ToolMcp } from '../share/tool-mcp';
import type { HandoffBook } from './handoff-book';
import type { HandoffConsent } from './handoff-consent';
import type { HandoffDesk } from './handoff-desk';

/** 앱 세션 탭의 "Moda에게 맡기기" (core → 앱 handoff) */
export interface HandoffView {
  readonly on: boolean;
  readonly tools: readonly Tool[];
  /** 도구의 명령으로 MCP를 넣고 빼는 중 */
  readonly busy: boolean;
  /** 켜려고 했지만 이 컴퓨터에 없는 도구 */
  readonly missing: readonly Tool[];
  readonly error: string | null;
}

export interface HandoffParts {
  readonly mcps: readonly Pick<ToolMcp, 'tool' | 'has' | 'install' | 'remove'>[];
  readonly hooks: readonly Pick<ToolHook, 'tool' | 'install' | 'remove'>[];
  readonly files: readonly Pick<HookFiles, 'write' | 'remove'>[];
  readonly window: Pick<LocalWindow, 'open' | 'close'>;
  readonly book: Pick<HandoffBook, 'use' | 'clear'>;
  readonly consent: Pick<HandoffConsent, 'clear'>;
  readonly desk: Pick<HandoffDesk, 'clear'>;
  readonly changed: (view: HandoffView) => void;
}

/**
 * Moda에게 맡기기의 스위치 (A2, docs/허브.md 5v). 지난 세션 붙이기와 따로 켠다: 저쪽은 읽기만, 이쪽은 일을 시작한다.
 *   켜기: 실행 파일 → 창구 → 고른 도구에 MCP와 소식 훅 / 끄기: 우리 것만 뺀다
 * 기본은 꺼짐이고 앱에서 사람이 누를 때만 바뀐다. 사람이 도구에서 MCP를 손으로 뺐으면 끈 것으로 본다
 */
export class Handoff {
  private tools: readonly Tool[];
  private attached = false;
  private error: string | null = null;
  private missing: readonly Tool[] = [];
  private line: Promise<void> = Promise.resolve();
  private waiting = 0;

  constructor(
    private readonly file: string,
    private readonly parts: HandoffParts,
  ) {
    this.tools = this.read();
  }

  attach(site: string, device: string): void {
    this.attached = true;
    this.error = null;
    this.parts.book.use(`${new URL(site).origin} ${device}`);
    const kept = this.parts.mcps.filter((m) => this.tools.includes(m.tool) && m.has());
    void this.apply(
      kept.map((m) => m.tool),
      [],
    );
  }

  async set(tools: readonly Tool[]): Promise<void> {
    if (!this.attached) return;
    this.error = null;
    await this.apply(tools, tools);
  }

  has(tool: Tool): boolean {
    return this.attached && this.tools.includes(tool);
  }

  /** 앱을 끌 때: 넣은 것은 두고 창구만 닫는다 */
  halt(): void {
    this.parts.window.close();
  }

  /** 로그아웃 */
  forget(): void {
    void this.apply([], []);
    this.attached = false;
    this.parts.window.close();
    this.parts.book.clear();
    this.parts.consent.clear();
    this.parts.desk.clear();
    this.changed();
  }

  view(): HandoffView {
    return {
      on: this.tools.length > 0,
      tools: this.tools,
      busy: this.waiting > 0,
      missing: this.missing,
      error: this.error,
    };
  }

  /** 켤 것을 맞춘다. add에 든 도구에는 MCP를 새로 넣는다. 차례로 하고, 된 도구만 켠 것으로 적는다 */
  private apply(want: readonly Tool[], add: readonly Tool[]): Promise<void> {
    this.waiting++;
    // 끄는 도구는 바로 받지 않는다
    this.tools = this.tools.filter((t) => want.includes(t));
    this.changed();
    this.line = this.line.then(async () => {
      const { mcps, hooks, files, window } = this.parts;
      const ready =
        want.length > 0 &&
        (await this.attempt(async () => {
          for (const f of files) f.write();
          await window.open();
        }));
      const on: Tool[] = [];
      const missing: Tool[] = [];
      for (const mcp of mcps) {
        const { tool } = mcp;
        const hook = hooks.find((h) => h.tool === tool);
        if (ready && want.includes(tool)) {
          const put = await this.attempt(async () => {
            if (add.includes(tool) && !mcp.has()) await mcp.install();
          });
          // 명령이 없는 도구는 넣은 것 없이 돌아온다
          if (put && !mcp.has()) missing.push(tool);
          if (!mcp.has()) continue;
          on.push(tool);
          // 소식 훅은 덤이라 넣지 못해도 맡기기는 켠다
          await this.attempt(async () => hook?.install());
        } else {
          await this.attempt(async () => hook?.remove());
          await this.attempt(() => mcp.remove());
        }
      }
      this.tools = on;
      this.missing = missing;
      if (on.length === 0) {
        window.close();
        await this.attempt(async () => {
          for (const f of files) f.remove();
        });
      }
      await this.attempt(async () => this.write());
      this.waiting--;
      this.changed();
    });
    return this.line;
  }

  private async attempt(work: () => Promise<unknown>): Promise<boolean> {
    try {
      await work();
      return true;
    } catch (error) {
      this.error ??= (error as Error).message;
      return false;
    }
  }

  private changed(): void {
    this.parts.changed(this.view());
  }

  private read(): readonly Tool[] {
    try {
      const { tools } = JSON.parse(readFileSync(this.file, 'utf8')) as { tools?: unknown };
      const known: readonly Tool[] = ['claude_code', 'codex'];
      return Array.isArray(tools) ? known.filter((t) => tools.includes(t)) : [];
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
