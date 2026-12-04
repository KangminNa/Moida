import type { HookLine } from './job-hooks';

/**
 * 저장소의 훅 파일 `.moida/hooks.json` (docs/운영.md D28 · 13.5 P5). 실행하지 않고 읽기만 한다 (StackManifest가 크기 · 링크를 본 글).
 * 모양은 서버의 훅 선언과 같다: on_start { note, run[] } · before_tool[] · after_change[] · before_finish[].
 * 러너는 명령 칸만 서버와 같은 한도로 보고(한 줄 300자 · 지점마다 8개 · 제어 문자 없음), 파일 전체는 repo_hooks_save로 알려
 * 서버가 다시 검사하고 프로젝트에 둔다 (before_tool은 서버가 판단한다). 파일이 어긋나면 명령을 하나도 돌리지 않는다
 */
export class RepoHooks {
  static readonly FILE = '.moida/hooks.json';
  static readonly SIZE_MAX = 16 * 1024;
  static readonly NONE = new RepoHooks(null, null, '', [], [], []);
  private static readonly POINTS = ['on_start', 'before_tool', 'after_change', 'before_finish'];
  private static readonly COMMANDS_MAX = 8;
  private static readonly COMMAND_MAX = 300;
  private static readonly NOTE_MAX = 2000;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: 명령 한 줄에 제어 문자를 막는다
  private static readonly CONTROL = /[\u0000-\u001f\u007f]/;

  private constructor(
    /** 읽은 선언 그대로 (서버에 알린다). 파일이 없거나 어긋나면 null */
    readonly raw: Readonly<Record<string, unknown>> | null,
    /** 어긋난 까닭 (일 기록 · 결과에 적는다). 없으면 null */
    readonly problem: string | null,
    readonly note: string,
    readonly onStart: readonly HookLine[],
    readonly afterChange: readonly HookLine[],
    readonly beforeFinish: readonly HookLine[],
  ) {}

  /** text: 저장소 맨 위의 .moida/hooks.json 글 (없으면 undefined) */
  static of(text: string | undefined): RepoHooks {
    if (text === undefined) return RepoHooks.NONE;
    const bad = (why: string) => new RepoHooks(null, `${RepoHooks.FILE}: ${why}`, '', [], [], []);
    if (text.length > RepoHooks.SIZE_MAX) return bad(`${RepoHooks.SIZE_MAX / 1024}KB까지예요`);
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      return bad('JSON이 아니에요');
    }
    if (!RepoHooks.isRecord(value)) return bad('객체가 아니에요');
    const unknown = Object.keys(value).filter((k) => !RepoHooks.POINTS.includes(k));
    if (unknown.length > 0) return bad(`모르는 훅 지점이에요: ${unknown.join(', ')}`);
    const start = value.on_start === undefined ? {} : value.on_start;
    if (!RepoHooks.isRecord(start)) return bad('on_start는 { note, run }이에요');
    const note = typeof start.note === 'string' ? start.note.trim() : '';
    if (
      start.note !== undefined &&
      (typeof start.note !== 'string' || note.length > RepoHooks.NOTE_MAX)
    )
      return bad(`on_start.note는 ${RepoHooks.NOTE_MAX}자까지의 글이에요`);
    const lists = [start.run, value.after_change, value.before_finish].map((list) =>
      RepoHooks.commands(list),
    );
    const [run, change, finish] = lists;
    if (!run || !change || !finish)
      return bad(
        `명령은 한 줄 ${RepoHooks.COMMAND_MAX}자 · 지점마다 ${RepoHooks.COMMANDS_MAX}개까지예요`,
      );
    const sourced = (lines: readonly string[]) => lines.map((line) => ({ source: 'repo', line }));
    return new RepoHooks(value, null, note, sourced(run), sourced(change), sourced(finish));
  }

  private static commands(raw: unknown): string[] | null {
    if (raw === undefined) return [];
    if (!Array.isArray(raw) || raw.length > RepoHooks.COMMANDS_MAX) return null;
    const lines = raw.map((l) => (typeof l === 'string' ? l.trim() : ''));
    const ok = lines.every(
      (l) => l !== '' && l.length <= RepoHooks.COMMAND_MAX && !RepoHooks.CONTROL.test(l),
    );
    return ok ? lines : null;
  }

  private static isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
}
