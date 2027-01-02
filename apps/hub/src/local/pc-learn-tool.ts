import type { HubTeach } from '../teach/hub-teach';
import { FIXES, type TeachChange, TeachWrong } from '../teach/teach-fix';
import type { TaughtItem } from '../teach/teach-view';
import { LocalRefusal, type LocalScripts } from './local-scripts';

// pc_learn (docs/허브.md 8r-2장): 사람이 한 번 보여 주는 것을 말로 시작하고, 배운 차례를 말로 고친다.
// 보는 것은 앱이 한다. Moda는 사람이 쓴 글을 받지 않고, 누른 것의 이름과 칸의 이름만 본다

type Args = Readonly<Record<string, unknown>>;

/** 도구 설명에 싣는 보여 준 일의 수 */
const TOLD_MAX = 20;
const CHANGES_MAX = 30;
const STARTED =
  '보기 시작했다. 기다리지 말고 지금 차례를 끝낸다. 답에는 "Chrome에서 평소처럼 한 번 해 보세요. 누른 저장과 제출은 실제로 됩니다. 끝나면 O.D나 앱의 다 했어요를 눌러 주세요"를 짧게 알린다. 배운 차례는 앱의 자동화 화면에 보인다';

export class PcLearnTool {
  static readonly NAME = 'pc_learn';

  constructor(
    private readonly scripts: Pick<LocalScripts, 'permitsNow' | 'chatOf'>,
    private readonly teach: Pick<HubTeach, 'start' | 'items' | 'fix'>,
  ) {}

  /** 보여 준 일의 이름을 설명 뒤에 붙인다: 묻지 않아도 무엇을 할 줄 아는지 안다 */
  told<T extends { readonly description: string }>(tool: T): T {
    const known = this.teach.items
      .slice(0, TOLD_MAX)
      .map((t) => `"${t.name}" (${t.url || t.site})`);
    if (known.length === 0) return tool;
    const list = ` 지금까지 보여 준 일: ${known.join(', ')}.`;
    return { ...tool, description: tool.description + list };
  }

  call(taskId: string, a: Args): object {
    if (a.step === 'start') return this.start(taskId, a);
    if (a.step === 'look') return PcLearnTool.seen(this.named(a));
    if (a.step !== 'fix') throw bad('step', 'start · look · fix 중 하나예요');
    try {
      const rename = typeof a.rename === 'string' ? a.rename : '';
      const now = this.teach.fix(this.named(a).id, PcLearnTool.changes(a.changes), {
        rename,
      });
      return PcLearnTool.seen(now);
    } catch (error) {
      if (error instanceof TeachWrong) throw new LocalRefusal('bad_change', error.message);
      throw error;
    }
  }

  private start(taskId: string, a: Args): object {
    const name = typeof a.name === 'string' ? a.name.trim() : '';
    if (!name) throw bad('name', '무엇을 보여 주는지 짧은 이름이 필요해요');
    const permits = this.scripts.permitsNow;
    const denied = permits?.deny({ hands: ['desktop'] }, 'desktop', null, 'read') ?? null;
    if (denied) throw new LocalRefusal(denied, '이 컴퓨터의 화면을 쓸 권한이 없거나 멈춰 있어요');
    if (!this.teach.start(name, this.scripts.chatOf(taskId)))
      throw new LocalRefusal('busy', '이미 보여 주는 중이에요');
    return { state: 'watching', note: STARTED };
  }

  private named(a: Args): TaughtItem {
    const name = typeof a.name === 'string' ? a.name.trim() : '';
    const { items } = this.teach;
    const found = items.filter((t) => t.name === name || t.id === name);
    const [one] = found;
    if (one && found.length === 1) return one;
    const all = items.map((t) => `"${t.name}"`).join(', ') || '없음';
    throw new LocalRefusal(
      'not_found',
      `그 이름의 보여 준 일이 하나가 아니에요. 지금 있는 것: ${all}`,
    );
  }

  private static changes(raw: unknown): TeachChange[] {
    const list = raw ?? [];
    if (!Array.isArray(list) || list.length > CHANGES_MAX)
      throw bad('changes', `${CHANGES_MAX}개까지의 목록이에요`);
    return list.map((c: Args | null) => {
      const to = FIXES.find((f) => f === c?.to);
      if (!c || !Number.isInteger(c.n) || !to)
        throw bad('changes', `{ n: 번호, to: ${FIXES.join(' | ')}, text? }예요`);
      return { n: c.n as number, to, ...(typeof c.text === 'string' ? { text: c.text } : {}) };
    });
  }

  private static seen({ name, site, url, lines, proof }: TaughtItem): object {
    return {
      ...{ name, site, url },
      steps: lines.map(({ n, on, what, pick }) => ({ n, on, do: what, ...(pick ? { pick } : {}) })),
      ...(proof ? { ends_with: proof } : {}),
    };
  }
}

const bad = (field: string, say: string) => new LocalRefusal('bad_input', `${field}: ${say}`);
