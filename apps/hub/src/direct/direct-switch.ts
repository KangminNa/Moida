import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Tool } from '@moida/transcript';
import type { HookFiles } from '../share/hook-files';
import type { LocalWindow } from '../share/local-window';
import { HookError, type HookKind, type ToolHook } from '../share/tool-hook';

const MATCH_ALL = '*';
export const STATE = 'moida-state';
export const OVERLAP = 'moida-overlap';
/** 훅이 생긴 Claude Code 버전. 이보다 옛 버전에는 그 훅을 넣지 않는다 */
const CLAUDE: readonly (HookKind & { event: string; since?: string })[] = [
  { event: 'UserPromptSubmit' },
  { event: 'PermissionRequest', matcher: MATCH_ALL },
  { event: 'PostToolUse', matcher: MATCH_ALL },
  { event: 'PostToolUseFailure', matcher: MATCH_ALL },
  { event: 'Stop' },
  { event: 'StopFailure' },
  { event: 'Interrupt', since: '2.1.335' },
  { event: 'SessionEnd' },
  // 겹친 파일을 AI에게 알리는 훅 (5p-6): 뒤에서 돌면 다음 차례에야 닿아 기다리게 두고, 파일을 만질 때만 돌게 한다
  { name: OVERLAP, event: 'UserPromptSubmit', background: false },
  {
    ...{ name: OVERLAP, event: 'PostToolUse', background: false },
    matcher: 'Read|Edit|Write|MultiEdit|NotebookEdit',
  },
].map((k) => ({ name: STATE, background: k.event !== 'SessionEnd', ...k }));
/** Codex의 옛 버전은 뒤에서 도는(async) 훅을 건너뛰어 기다리게 둔다. 앱이 없으면 바로 끝난다 */
const CODEX: readonly (HookKind & { event: string; since?: string })[] = [
  { event: 'UserPromptSubmit' },
  { event: 'PermissionRequest', matcher: MATCH_ALL },
  { event: 'PostToolUse', matcher: MATCH_ALL },
  { event: 'Stop' },
  { event: 'Interrupt' },
  { event: 'SessionEnd' },
].map((k) => ({ name: STATE, ...k }));

export interface DirectSwitchView {
  readonly on: boolean;
  readonly busy: boolean;
  readonly tools: readonly Tool[];
  readonly error: string | null;
}

export interface DirectSwitchParts {
  readonly hook: (
    tool: Tool,
    kind: HookKind,
  ) => Pick<ToolHook, 'file' | 'has' | 'install' | 'remove'>;
  readonly files: Pick<HookFiles, 'write' | 'remove'>;
  readonly window: Pick<LocalWindow, 'open' | 'close'>;
  /** 이 컴퓨터의 Claude Code 버전. 없거나 모르면 null */
  readonly claudeVersion: () => Promise<string | null>;
  readonly changed: (view: DirectSwitchView) => void;
}

/**
 * "직접 연 세션도 보기" 스위치 (docs/허브.md 5p-3). 기본은 꺼짐이고 앱에서 누를 때만 바뀐다. 이 컴퓨터 안에서만 돌아 로그인과 상관없다.
 * 켜져 있는지는 도구의 설정에 우리 훅이 있는지로 본다: 사람이 손으로 뺐으면 꺼진 것이다
 */
export class DirectSwitch {
  /** 이보다 옛 Claude Code는 모르는 훅 이름이 하나라도 있으면 사용자의 설정 파일 전체를 무시한다 */
  static readonly CLAUDE_MIN = '2.1.101';
  private error: string | null = null;
  private busy = false;
  private line: Promise<void> = Promise.resolve();

  constructor(private readonly parts: DirectSwitchParts) {}

  /** 앱을 켤 때: 켜져 있으면 앱의 지금 자리로 파일을 다시 쓰고, 그새 올린 도구에 맞춰 훅을 고친다 */
  open(): Promise<void> {
    return this.inTurn(async () => {
      if (this.on.length > 0) await this.install(this.on);
    });
  }

  set(on: boolean): Promise<void> {
    return this.inTurn(async () => {
      if (on) return this.install(['claude_code', 'codex']);
      this.parts.window.close();
      for (const tool of this.on) for (const hook of this.all(tool)) hook.remove();
      this.parts.files.remove();
    });
  }

  /** 앱을 끌 때: 창구만 닫는다. 훅은 앱이 없으면 바로 끝난다 */
  halt(): void {
    this.parts.window.close();
  }

  view(): DirectSwitchView {
    const tools = this.on;
    return { on: tools.length > 0, busy: this.busy, tools, error: this.error };
  }

  /** 우리 훅이 든 도구 */
  private get on(): Tool[] {
    return (['claude_code', 'codex'] as const).filter((t) => this.all(t).some((h) => h.has()));
  }

  private all(tool: Tool) {
    return (tool === 'codex' ? CODEX : CLAUDE).map((kind) => this.parts.hook(tool, kind));
  }

  private async install(tools: readonly Tool[]): Promise<void> {
    // 설정 폴더가 없으면 쓰지 않는 도구다
    const here = tools.filter((t) => this.all(t).some((h) => existsSync(dirname(h.file))));
    if (here.length === 0) throw new HookError('이 컴퓨터에서 Claude Code나 Codex를 찾지 못했어요');
    this.parts.files.write();
    await this.parts.window.open();
    const failed: string[] = [];
    for (const tool of here) {
      try {
        if (tool === 'codex') for (const hook of this.all(tool)) hook.install();
        else this.claude(await this.parts.claudeVersion());
      } catch (error) {
        failed.push((error as Error).message);
      }
    }
    if (this.on.length === 0) {
      this.parts.window.close();
      this.parts.files.remove();
    }
    if (failed.length > 0) throw new HookError(failed.join(' · '));
  }

  private claude(version: string | null): void {
    if (version === null)
      throw new HookError('Claude Code의 버전을 확인하지 못해 연결하지 않았어요');
    if (DirectSwitch.older(version, DirectSwitch.CLAUDE_MIN))
      throw new HookError(
        `Claude Code ${version}에는 연결할 수 없어요. ${DirectSwitch.CLAUDE_MIN} 이상으로 올려 주세요`,
      );
    for (const kind of CLAUDE) {
      const hook = this.parts.hook('claude_code', kind);
      if (kind.since && DirectSwitch.older(version, kind.since)) hook.remove();
      else hook.install();
    }
  }

  static older(version: string, than: string): boolean {
    const [a, b] = [version, than].map((v) => v.split('.').map((n) => Number.parseInt(n, 10) || 0));
    for (let i = 0; i < 3; i++) {
      const gap = (a?.[i] ?? 0) - (b?.[i] ?? 0);
      if (gap !== 0) return gap < 0;
    }
    return false;
  }

  /** 켜고 끄기를 차례로. 고치지 못한 까닭은 화면에 */
  private inTurn(work: () => Promise<void>): Promise<void> {
    this.line = this.line.then(async () => {
      this.busy = true;
      this.error = null;
      this.parts.changed(this.view());
      try {
        await work();
      } catch (error) {
        this.error = (error as Error).message;
      }
      this.busy = false;
      this.parts.changed(this.view());
    });
    return this.line;
  }
}
