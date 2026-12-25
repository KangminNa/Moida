import { extname, join } from 'node:path';
import { SecretScrubber } from './secret-scrubber';

/** Claude Code가 훅에 주는 것 (PreToolUse · PostToolUse) 가운데 쓰는 칸 */
export interface HookInput {
  hook_event_name?: unknown;
  tool_name?: unknown;
  tool_input?: unknown;
  tool_response?: unknown;
}

const BROKEN = '[비밀값을 가리지 못해 이 결과는 보이지 않아요]';
const KEPT =
  '이름표([비밀 …])는 가려진 비밀값이라 그대로 쓰면 원래 값이 지워져요. 그 줄은 두고 다른 줄만 고치세요. 비밀값은 프로그램이 환경 변수나 파일에서 직접 읽게 하세요';

/**
 * Claude Code의 훅 (docs/비밀가리기.md): 도구의 결과를 AI가 보기 전에 가리고, 이름표가 든 글을 파일 · 명령에 쓰는 것은 막는다.
 * 실패한 명령의 출력은 Claude Code가 훅으로 바꿔 주지 않아 가리지 못한다 (2.1.302 · 2.1.358에서 확인)
 */
export class MaskHook {
  /** 고치는 도구: 이름표가 그대로 저장되면 비밀값이 지워진다 */
  static readonly WRITES = 'Write|Edit|MultiEdit|NotebookEdit|Bash';
  private static readonly TIMEOUT_S = 20;
  /** AI가 바로 이어 써야 하는 10분짜리 파일 표 */
  private static readonly TICKETS = /__begin_(?:upload|download)$/;
  /** 그림 바이트. 글이 아니다 */
  private static readonly BYTES = new Set(['base64', 'data']);

  constructor(private readonly scrubber: Pick<SecretScrubber, 'scrub'>) {}

  /** 훅으로 띄울 스크립트. 저장소에서는 .ts, 빌드한 것에서는 .js */
  static get script(): string {
    return join(__dirname, `mask-hook-main${extname(__filename)}`);
  }

  /** Claude Code settings.json의 hooks에 넣을 것. 셸을 거치지 않게 인자를 따로 적는다 */
  static settings(command: string, args: readonly string[]): Record<string, object[]> {
    const hook = { type: 'command', command, args, timeout: MaskHook.TIMEOUT_S };
    return {
      PreToolUse: [{ matcher: MaskHook.WRITES, hooks: [hook] }],
      PostToolUse: [{ matcher: '*', hooks: [hook] }],
    };
  }

  /** 훅의 답. 바꿀 것이 없으면 null */
  answer(input: HookInput): object | null {
    const hookEventName = input.hook_event_name;
    if (hookEventName === 'PreToolUse') {
      if (!SecretScrubber.marked(JSON.stringify(input.tool_input ?? null))) return null;
      return MaskHook.output({
        hookEventName,
        permissionDecision: 'deny',
        permissionDecisionReason: KEPT,
      });
    }
    if (hookEventName !== 'PostToolUse') return null;
    if (MaskHook.TICKETS.test(String(input.tool_name))) return null;
    const before = input.tool_response;
    const after = this.masked(before);
    return JSON.stringify(after) === JSON.stringify(before)
      ? null
      : MaskHook.output({ hookEventName, updatedToolOutput: after });
  }

  /** 가리다 실패하면 원래 글 대신 못 가렸다고 보인다 */
  private masked(value: unknown): unknown {
    try {
      return MaskHook.each(value, (text) => this.scrubber.scrub(text));
    } catch {
      return MaskHook.each(value, () => BROKEN);
    }
  }

  /** 결과의 모양은 그대로 두고 글만 바꾼다: 모양이 다르면 Claude Code가 원래 결과를 쓴다 */
  private static each(value: unknown, change: (text: string) => string): unknown {
    if (typeof value === 'string') return change(value);
    if (Array.isArray(value)) return value.map((v) => MaskHook.each(v, change));
    if (typeof value !== 'object' || value === null) return value;
    return Object.fromEntries(
      Object.entries(value).map(([key, v]) => [
        key,
        MaskHook.BYTES.has(key) && typeof v === 'string' ? v : MaskHook.each(v, change),
      ]),
    );
  }

  private static output(hookSpecificOutput: object): object {
    return { hookSpecificOutput };
  }
}
