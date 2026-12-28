import { BaseRequest } from '../../platform';
import { HubMessageInput } from '../link/hub-message.input';
import type { DirectSession } from './hub-direct.view';

// 앱이 알린, 사람이 직접 연 Claude Code · Codex 세션의 지금 목록 (docs/허브.md 5p-4). 서버는 메모리에만 두고 표에 쓰지 않는다

/** 앱의 direct.state { items }. 늘 목록 전체다. 적힌 칸 말고는 받지 않는다 (경로 · 말 · 명령이 섞여 오지 않게) */
export class HubDirectInput extends BaseRequest {
  static readonly MAX = 30;
  static readonly TOOLS: readonly string[] = ['claude_code', 'codex'];
  static readonly STATES: readonly DirectSession['state'][] = [
    'work',
    'wait',
    'done',
    'fail',
    'halt',
    'quiet',
  ];
  private static readonly KEYS = ['tool', 'session', 'folder', 'state', 'at'];

  private constructor(readonly items: readonly DirectSession[]) {
    super();
  }

  static from(raw: unknown): HubDirectInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, ['items']);
      const rows = (raw as { items?: unknown } | null)?.items;
      const items = f.nestedList('items', HubDirectInput.MAX).map((i, n): DirectSession => {
        HubMessageInput.only(i, Array.isArray(rows) ? rows[n] : null, HubDirectInput.KEYS);
        const tool = i.text('tool', 20);
        if (!HubDirectInput.TOOLS.includes(tool))
          i.reject('tool', `${HubDirectInput.TOOLS.join(' · ')} 중 하나여야 해요`);
        const said = i.text('state', 10);
        const state = HubDirectInput.STATES.find((s) => s === said);
        if (!state) i.reject('state', `${HubDirectInput.STATES.join(' · ')} 중 하나여야 해요`);
        const folder = i.optionalText('folder', 80) ?? '';
        if (/[\\/]/.test(folder)) i.reject('folder', '폴더의 이름만 보내 주세요');
        const at = new Date(i.text('at', 40));
        if (Number.isNaN(at.getTime())) i.reject('at', '때의 모양이 아니에요');
        return { tool, session: i.text('session', 200), folder, state: state ?? 'quiet', at };
      });
      return new HubDirectInput(items);
    });
  }
}
