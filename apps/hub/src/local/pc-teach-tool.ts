import type { IconTeach } from '../page/icon-teach';
import type { ScriptSpec } from '../script';
import type { LocalScripts } from './local-scripts';
import { scriptResult, type ToolResult } from './pc-view';

type Args = Readonly<Record<string, unknown>>;

const WAIT_MS = 90_000;

// pc_teach (docs/허브.md 8n-2장): 데스크톱 손의 site.teach 한 단계로 돌려 권한 · 멈춤 · 기록을 다른 pc_*와 똑같이 지난다.
// 아이콘 사진은 서버의 기록에 싣지 않고 여기서 Moda의 답에만 붙인다
export class PcTeachTool {
  static readonly NAME = 'pc_teach';

  constructor(
    private readonly scripts: LocalScripts,
    private readonly icons: Pick<IconTeach, 'taken'>,
  ) {}

  async call(taskId: string, a: Args): Promise<ToolResult> {
    const id = this.scripts.run(taskId, PcTeachTool.script(a), false, null);
    const { content, ...rest } = scriptResult(await this.scripts.wait(taskId, id, WAIT_MS));
    const photos = this.icons.taken(id).flatMap(({ icon, photo }) => [
      { type: 'text', text: `icon ${icon}` },
      { type: 'image', data: photo, mimeType: 'image/jpeg' },
    ]);
    return { ...rest, content: [...content, ...photos] };
  }

  private static script(a: Args): ScriptSpec {
    const site = typeof a.site === 'string' ? a.site.slice(0, 253) : '';
    const args: Record<string, unknown> = { site };
    for (const key of ['step', 'icon', 'name']) if (a[key] !== undefined) args[key] = a[key];
    return {
      goal: `${site.slice(0, 100)} 아이콘 이름 ${a.step === 'save' ? '저장' : '보기'}`,
      scope: { hands: ['desktop'], sites: [], apps: [], folders: [] },
      steps: [{ kind: 'exact', hand: 'desktop', verb: 'site.teach', args }],
      limits: { seconds: 80, retries: 0, l2_turns: 0 },
    };
  }
}
