import type { LiveDesk } from '../live/live-desk';
import type { ScriptSpec } from '../script';
import { LocalRefusal, type LocalScripts } from './local-scripts';
import { scriptResult, type ToolResult } from './pc-view';

type Args = Readonly<Record<string, unknown>>;

const WAIT_MS = 120_000;
const VERBS: Readonly<Record<string, { readonly verb: string; readonly keys: readonly string[] }>> =
  {
    pc_page_use: { verb: 'page', keys: ['path', 'size', 'do', 'photo', 'port'] },
    pc_page_problems: { verb: 'problems', keys: ['id', 'why', 'again'] },
  };

// pc_page_use · pc_page_problems (docs/허브.md 5d-10장): pc_page_shot처럼 셸 손의 한 단계로 돌린다.
// 페이지의 글과 사진은 스크립트의 결과(서버의 기록)에 싣지 않고 여기서 Moda의 답에만 붙인다
export class PcPageTool {
  static readonly NAMES: ReadonlySet<string> = new Set(Object.keys(VERBS));

  constructor(
    private readonly scripts: LocalScripts,
    private readonly live: Pick<LiveDesk, 'taken' | 'folderOf'>,
  ) {}

  async call(taskId: string, name: string, a: Args): Promise<ToolResult> {
    const id = this.scripts.run(taskId, this.script(name, a), false, null);
    const { content } = scriptResult(await this.scripts.wait(taskId, id, WAIT_MS));
    const held = this.live.taken(id);
    if (!held) return { content };
    const photos = held.photos.map((data) => ({ type: 'image', data, mimeType: 'image/jpeg' }));
    return { content: [...content, { type: 'text', text: held.text }, ...photos] };
  }

  private script(name: string, a: Args): ScriptSpec {
    const tool = VERBS[name];
    if (!tool || typeof a.proc_id !== 'string' || !/^p[0-9a-f]{4,40}$/.test(a.proc_id))
      throw new LocalRefusal('invalid', 'proc_id: shell.start가 준 procId를 적어요');
    const folder = this.live.folderOf(a.proc_id);
    if (folder === null)
      throw new LocalRefusal(
        'no_proc',
        '없는 개발 서버예요. shell.start로 켜고 그 procId를 적어요',
      );
    const args: Record<string, unknown> = { proc_id: a.proc_id };
    for (const key of tool.keys) if (a[key] !== undefined) args[key] = a[key];
    const goal =
      tool.verb === 'page'
        ? `화면 열어 보기 ${String(a.path ?? '').slice(0, 80)}`.trim()
        : a.again === true
          ? '고친 뒤 다시 눌러 보기'
          : '찾은 문제 보기';
    return {
      goal,
      scope: { hands: ['shell'], sites: [], apps: [], folders: [folder] },
      steps: [{ kind: 'exact', hand: 'shell', verb: tool.verb, args }],
      limits: { seconds: 110, retries: 0, l2_turns: 0 },
    };
  }
}
