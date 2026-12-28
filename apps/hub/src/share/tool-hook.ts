import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { Tool } from '@moida/transcript';

/** 우리 훅 하나: 스크립트 이름 · 기다리는 동안 보일 글 · 듣는 때(없으면 사용자의 말)와 고르는 도구 */
export interface HookKind {
  readonly name: string;
  readonly status?: string;
  readonly event?: string;
  readonly matcher?: string;
  /** 도구를 기다리게 하지 않고 뒤에서 돈다 (Claude Code) */
  readonly background?: boolean;
}

type Shape = Record<string, unknown>;
interface Handler {
  command?: unknown;
  args?: unknown;
}

/** 도구의 설정 파일을 고치지 못했다 (읽을 수 없는 모양 · 쓰기 실패). 까닭은 화면에 보인다 */
export class HookError extends Error {}

/**
 * Claude Code · Codex의 사용자 설정에 우리 훅 하나를 넣고 뺀다 (F1, docs/세션.md 11장).
 *   Claude Code: ~/.claude/settings.json (CLAUDE_CONFIG_DIR) · Codex: ~/.codex/hooks.json (CODEX_HOME). 훅의 모양은 둘이 같다
 * 사용자의 설정 · 다른 훅은 그대로 둔다. 우리 것은 명령에 든 스크립트 이름으로 알아본다. 읽을 수 없는 모양이면 건드리지 않는다.
 * 명령은 늘 같은 글이다: Codex는 명령이 바뀌면 사용자에게 믿을지 다시 묻는다. 바뀌는 앱의 자리는 HookFiles의 실행 파일이 안다
 */
export class ToolHook {
  private static readonly EVENT = 'UserPromptSubmit';
  static readonly NAME = 'moida-context';
  /** 도구가 훅을 기다리는 시간(초). 스크립트는 12초에 스스로 끝난다 */
  static readonly TIMEOUT_S = 15;

  constructor(
    readonly tool: Tool,
    /** HookFiles의 실행 파일 */
    private readonly bin: string,
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly env: NodeJS.ProcessEnv = process.env,
    private readonly home: string = homedir(),
    /** 맡긴 일의 소식(A2)은 moida-done, 비밀값 가리기는 moida-mask */
    private readonly kind: HookKind = { name: ToolHook.NAME, status: '지난 세션을 고르는 중' },
  ) {}

  private get event(): string {
    return this.kind.event ?? ToolHook.EVENT;
  }

  /** 고칠 설정 파일. 폴더를 여럿 적어 두었으면(쉼표) 첫째 */
  get file(): string {
    const [key, folder, name] =
      this.tool === 'codex'
        ? (['CODEX_HOME', '.codex', 'hooks.json'] as const)
        : (['CLAUDE_CONFIG_DIR', '.claude', 'settings.json'] as const);
    const root = this.env[key]?.split(',')[0]?.trim() || join(this.home, folder);
    return join(root, name);
  }

  has(): boolean {
    const settings = this.read();
    return settings !== null && this.handlers(settings).some((h) => this.ours(h));
  }

  /** 우리 훅을 넣는다. 있으면 지금 명령으로 고친다 */
  install(): void {
    const settings = this.readable();
    const ours = this.handler();
    const mine = this.handlers(settings).find((h) => this.ours(h));
    if (mine) {
      if (JSON.stringify(mine) === JSON.stringify(ours)) return;
      for (const key of Object.keys(mine)) delete (mine as Shape)[key];
      Object.assign(mine, ours);
      this.write(settings);
      return;
    }
    const hooks = settings.hooks ?? {};
    if (typeof hooks !== 'object' || Array.isArray(hooks)) throw this.unreadable();
    const groups = (hooks as Shape)[this.event] ?? [];
    if (!Array.isArray(groups)) throw this.unreadable();
    settings.hooks = { ...hooks, [this.event]: [...groups, this.group(ours)] };
    this.write(settings);
  }

  /** 우리 훅만 뺀다. 그래서 비는 묶음 · 이벤트 · hooks도 뺀다 */
  remove(): void {
    if (!existsSync(this.file)) return;
    const settings = this.readable();
    if (!this.handlers(settings).some((h) => this.ours(h))) return;
    const hooks = settings.hooks as Shape;
    const kept = (hooks[this.event] as unknown[]).flatMap((group) => {
      const list = (group as { hooks?: unknown } | null)?.hooks;
      if (!Array.isArray(list)) return [group];
      const left = list.filter((h) => !this.ours(h));
      if (left.length === list.length) return [group];
      return left.length === 0 ? [] : [{ ...(group as object), hooks: left }];
    });
    if (kept.length > 0) hooks[this.event] = kept;
    else delete hooks[this.event];
    if (Object.keys(hooks).length === 0) delete settings.hooks;
    this.write(settings);
  }

  private group(ours: Shape): Shape {
    const { matcher } = this.kind;
    return { ...(matcher ? { matcher } : {}), hooks: [ours] };
  }

  /** 넣을 훅. Windows의 Claude Code는 셸이 사람마다 달라(Git Bash · PowerShell) 셸 없이 cmd로 바로 부른다 */
  private handler(): Shape {
    const { status, background } = this.kind;
    const rest = {
      timeout: ToolHook.TIMEOUT_S,
      ...(status ? { statusMessage: status } : {}),
      ...(background ? { async: true } : {}),
    };
    if (this.platform !== 'win32') {
      const quoted = `'${this.bin.replaceAll("'", "'\\''")}'`;
      return { type: 'command', command: `${quoted} ${this.tool}`, ...rest };
    }
    if (this.tool === 'codex')
      return { type: 'command', command: `"${this.bin}" ${this.tool}`, ...rest };
    return {
      type: 'command',
      command: 'cmd.exe',
      args: ['/d', '/c', this.bin, this.tool],
      ...rest,
    };
  }

  private ours(handler: unknown): boolean {
    const h = handler as Handler | null;
    const words = [h?.command, ...(Array.isArray(h?.args) ? h.args : [])];
    return words.some((w) => typeof w === 'string' && w.includes(this.kind.name));
  }

  private handlers(settings: Shape): Handler[] {
    const groups = (settings.hooks as Shape | undefined)?.[this.event];
    if (!Array.isArray(groups)) return [];
    return groups.flatMap((g) => {
      const list = (g as { hooks?: unknown } | null)?.hooks;
      return Array.isArray(list) ? (list as Handler[]) : [];
    });
  }

  private readable(): Shape {
    const settings = this.read();
    if (settings === null) throw this.unreadable();
    return settings;
  }

  private unreadable(): HookError {
    return new HookError(`읽을 수 없는 설정 파일이라 고치지 않았어요: ${this.file}`);
  }

  /** 설정. 없거나 빈 파일이면 빈 것, 읽을 수 없는 모양이면 null */
  private read(): Shape | null {
    if (!existsSync(this.file)) return {};
    try {
      const text = readFileSync(this.file, 'utf8').replace(/^\uFEFF/, '');
      if (!text.trim()) return {};
      const parsed: unknown = JSON.parse(text);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Shape)
        : null;
    } catch {
      return null;
    }
  }

  /** 도구가 반쯤 쓴 파일을 읽지 않게 옮겨 쓴다. 설정이 링크(dotfiles)면 링크가 가리키는 파일을 고친다 */
  private write(settings: Shape): void {
    try {
      const real = existsSync(this.file) ? realpathSync(this.file) : this.file;
      mkdirSync(dirname(real), { recursive: true });
      const temp = `${real}.moida.tmp`;
      writeFileSync(temp, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
      renameSync(temp, real);
    } catch (error) {
      throw new HookError(`설정 파일을 쓰지 못했어요: ${(error as Error).message}`);
    }
  }
}
