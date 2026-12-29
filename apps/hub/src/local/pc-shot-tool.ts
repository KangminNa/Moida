import type { ScriptSpec } from '../script';
import type { PageShots } from '../shot/page-shots';
import { LocalRefusal, type LocalScripts } from './local-scripts';
import { scriptResult, type ToolResult } from './pc-view';

type Args = Readonly<Record<string, unknown>>;

const WAIT_MS = 120_000;

// pc_page_shot (docs/허브.md 5d-3장): 셸 손의 shot 한 단계로 돌려 권한 · 줄 · 멈춤 · 기록을 다른 pc_*와 똑같이 지난다.
// 사진은 스크립트의 결과(서버의 기록)에 싣지 않고 여기서 Moda의 답에만 붙인다
export class PcShotTool {
  static readonly NAME = 'pc_page_shot';

  constructor(
    private readonly scripts: LocalScripts,
    private readonly shots: Pick<PageShots, 'taken' | 'folderOf'>,
  ) {}

  async call(taskId: string, a: Args): Promise<ToolResult> {
    const id = this.scripts.run(taskId, this.script(a), false, null);
    const done = await this.scripts.wait(taskId, id, WAIT_MS);
    const { content } = scriptResult(done);
    const photos = this.shots.taken(id).map(({ jpeg }) => ({
      type: 'image',
      data: jpeg.toString('base64'),
      mimeType: 'image/jpeg',
    }));
    return { content: [...content, ...photos] };
  }

  private script(a: Args): ScriptSpec {
    if (typeof a.proc_id !== 'string' || !/^p[0-9a-f]{4,40}$/.test(a.proc_id))
      throw new LocalRefusal('invalid', 'proc_id: shell.start가 준 procId를 적어요');
    const folder = this.shots.folderOf(a.proc_id);
    if (folder === null)
      throw new LocalRefusal(
        'no_proc',
        '없는 개발 서버예요. shell.start로 켜고 그 procId를 적어요',
      );
    const args: Record<string, unknown> = { proc_id: a.proc_id };
    for (const key of ['path', 'when', 'note', 'port'])
      if (a[key] !== undefined) args[key] = a[key];
    return {
      goal: `화면 확인 ${String(a.path ?? '/').slice(0, 80)}`,
      scope: { hands: ['shell'], sites: [], apps: [], folders: [folder] },
      steps: [{ kind: 'exact', hand: 'shell', verb: 'shot', args }],
      limits: { seconds: 110, retries: 0, l2_turns: 0 },
    };
  }
}
