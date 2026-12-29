import { isAbsolute } from 'node:path';
import { LocalWindow } from '../share/local-window';
import type { DirectEvent } from './direct-sessions';

/**
 * 직접 연 세션의 상태를 받는 창구. 돌려주는 것은 그 세션과 겹친 파일의 글(5p-6)뿐이다: 이 비밀이 새어도 O.D의 모습을 바꾸거나 그 글을 볼 수만 있다.
 * Claude Code의 상태 훅은 뒤에서 돌아 글이 늦게 닿으므로 따로 기다리는 훅이 /overlap으로 묻고, Codex는 상태 훅이 답을 바로 붙인다
 */
export class DirectWindow extends LocalWindow {
  private static readonly FILES_MAX = 20;
  /** Codex가 붙인 글을 받는 때 */
  private static readonly SAYS = ['UserPromptSubmit', 'PostToolUse'];

  constructor(
    file: string,
    heard: (event: DirectEvent) => void,
    /** 그 세션의 AI가 아직 모르는 겹친 파일. 없으면 '' */
    note: (session: string, agent: string) => string,
  ) {
    super(
      file,
      new Map([
        [
          '/state',
          async (body: string) => {
            const event = DirectWindow.eventOf(body);
            if (!event) return null;
            heard(event);
            const says = event.tool === 'codex' && DirectWindow.SAYS.includes(event.event);
            return says ? { text: note(event.session, event.agent) } : {};
          },
        ],
        [
          '/overlap',
          async (body: string) => {
            const asked = DirectWindow.askedOf(body);
            return asked && { text: note(asked.session, asked.agent) };
          },
        ],
      ]),
    );
  }

  private static askedOf(body: string): { session: string; agent: string } | null {
    try {
      const { session, agent } = JSON.parse(body) as Record<string, unknown>;
      const ok = [session, agent].every((v) => typeof v === 'string' && v.length <= 200);
      return ok && session ? { session: session as string, agent: agent as string } : null;
    } catch {
      return null;
    }
  }

  /** 모양이 틀리면 null */
  static eventOf(body: string): DirectEvent | null {
    try {
      const got = JSON.parse(body) as Record<string, unknown>;
      const str = (key: string, max: number) => {
        const v = got[key];
        return typeof v === 'string' && v.length <= max ? v : null;
      };
      const { tool } = got;
      const [event, session] = [str('event', 40), str('session', 200)];
      const [folder, agent, act] = [str('folder', 80), str('agent', 12), str('act', 12)];
      if ((tool !== 'claude_code' && tool !== 'codex') || !event || !session) return null;
      if (folder === null || agent === null || act === null) return null;
      const files = Array.isArray(got.files) ? got.files.slice(0, DirectWindow.FILES_MAX) : [];
      return {
        ...{ tool, event, session, folder, cwd: str('cwd', 1000) || null, agent, act },
        files: files.filter((f) => typeof f === 'string' && f.length <= 1000 && isAbsolute(f)),
      };
    } catch {
      return null;
    }
  }
}
