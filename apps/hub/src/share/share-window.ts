import type { Tool } from '@moida/transcript';
import { LocalWindow } from './local-window';

/** 훅이 묻는 것 하나 */
export interface ContextAsk {
  readonly tool: Tool;
  readonly sessionId: string;
  readonly transcript: string | null;
  readonly cwd: string | null;
  readonly prompt: string;
}

/** 사람의 AI 도구가 부른 MCP 도구 하나 (hooks/moida-past.mjs · moida-moda.mjs) */
export interface ToolCall {
  readonly tool: Tool;
  readonly name: string;
  readonly args: Readonly<Record<string, unknown>>;
  /** 도구가 도는 폴더 */
  readonly cwd: string | null;
}

export interface ToolAnswer {
  readonly text: string;
  readonly isError: boolean;
}

/**
 * 지난 세션의 창구 (docs/세션.md 11장). 답은 글뿐이고 읽기만 한다.
 *   POST /context (F1) 붙일 글 · POST /past (F2) 지난 세션 찾기 도구 하나
 * 앱의 손을 부르는 로컬 MCP(PcMcp) · Moda에게 맡기는 창구(A2)와 따로 둔다: 이 비밀이 새어도 읽기 밖의 일은 못 한다
 */
export class ShareWindow extends LocalWindow {
  constructor(
    /** 훅이 읽는 자리 파일 (~/.moida/share-window.json) */
    file: string,
    answer: (ask: ContextAsk) => Promise<string>,
    past: (call: ToolCall) => Promise<ToolAnswer>,
  ) {
    super(
      file,
      new Map([
        [
          '/context',
          async (body: string) => {
            const ask = ShareWindow.askOf(body);
            return ask && { text: await answer(ask).catch(() => '') };
          },
        ],
        [
          '/past',
          async (body: string) => {
            const call = ShareWindow.callOf(body);
            return call && past(call);
          },
        ],
      ]),
    );
  }

  static callOf(body: string): ToolCall | null {
    const from = ShareWindow.fromOf(body);
    const { name, args } = from?.raw ?? {};
    if (!from || typeof name !== 'string' || !args || typeof args !== 'object') return null;
    return { tool: from.tool, name, args: args as Record<string, unknown>, cwd: from.cwd };
  }

  /** 어느 도구가 어느 폴더에서 불렀나 */
  static fromOf(
    body: string,
  ): (Pick<ToolCall, 'tool' | 'cwd'> & { raw: Record<string, unknown> }) | null {
    try {
      const raw = JSON.parse(body) as Record<string, unknown>;
      const { tool, cwd } = raw;
      if (tool !== 'claude_code' && tool !== 'codex') return null;
      return { tool, cwd: typeof cwd === 'string' ? cwd : null, raw };
    } catch {
      return null;
    }
  }

  private static askOf(body: string): ContextAsk | null {
    try {
      const raw = JSON.parse(body) as Record<string, unknown>;
      const text = (key: string) => (typeof raw[key] === 'string' ? (raw[key] as string) : null);
      const tool = text('tool');
      const sessionId = text('session_id');
      const prompt = text('prompt');
      if (tool !== 'claude_code' && tool !== 'codex') return null;
      if (!sessionId || !/^[A-Za-z0-9_-]{1,100}$/.test(sessionId) || prompt === null) return null;
      return { tool, sessionId, transcript: text('transcript_path'), cwd: text('cwd'), prompt };
    } catch {
      return null;
    }
  }
}
