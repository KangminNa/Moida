import { LocalWindow } from '../share/local-window';
import type { DirectEvent } from './direct-sessions';

/** 직접 연 세션의 상태를 받는 창구. 받기만 하고 아무것도 돌려주지 않는다: 이 비밀이 새어도 O.D의 모습만 바꿀 수 있다 */
export class DirectWindow extends LocalWindow {
  constructor(file: string, heard: (event: DirectEvent) => void) {
    super(
      file,
      new Map([
        [
          '/state',
          async (body: string) => {
            const event = DirectWindow.eventOf(body);
            if (event) heard(event);
            return event && {};
          },
        ],
      ]),
    );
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
      return { tool, event, session, folder, cwd: str('cwd', 1000) || null, agent, act };
    } catch {
      return null;
    }
  }
}
