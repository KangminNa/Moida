import { HandError, type VerbContext } from '../hands';
import type { IconLabel } from '../label-book';

// 그림을 보고 알아낸 이름(icon-guess.ts)으로 누르기 (docs/허브.md 8n-3장). 뻔한 메뉴 그림이면 그냥 누르고,
// 헷갈리면 그 사진과 함께 한 번 묻는다. 일을 해낸 뒤에만 그 이름을 다음에도 쓴다

export class IconTrust {
  /** 마지막에 누른 아이콘 */
  private used: IconLabel | null = null;
  /** 사람이 맞다고 한 것 · 아니라고 한 것 (자취) */
  private readonly yes = new Map<string, IconLabel>();
  private readonly no = new Set<string>();

  constructor(
    private readonly ctx: VerbContext,
    private readonly learn: (label: IconLabel) => void,
  ) {}

  /** wrote는 이 페이지에 쓴 글. 있으면 그 글이 나갈 수도 있어 묻는다 */
  trusts({ guess, mark }: IconLabel, wrote: string): boolean {
    return guess?.yes === true || this.yes.has(mark.all) || (!!guess?.sure && guess.menu && !wrote);
  }

  /** 아니라고 하면 일을 멈추지 않고 다른 것을 찾게 한다. 같은 것을 다시 묻지 않는다 */
  async ask(label: IconLabel, wrote: string): Promise<void> {
    const { name, mark, photo, guess } = label;
    const detail = {
      title: `"${name}" 아이콘이 맞나요?`,
      fields: wrote ? [{ label: '글', value: wrote.replace(' · 쓴 글: ', '') }] : [],
      icon: photo,
    };
    if (this.no.has(mark.all) || !(await this.ctx.ask(`"${name}" 아이콘 누르기${wrote}`, detail))) {
      this.no.add(mark.all);
      throw new HandError('not_found', `사람이 "${name}" 아이콘이 아니라고 했습니다`);
    }
    this.ctx.signal.throwIfAborted();
    const { sure = false, menu = false } = guess ?? {};
    this.yes.set(mark.all, { ...label, guess: { sure, menu, yes: true } });
  }

  pressed(label: IconLabel): void {
    this.used = label;
  }

  /** 일을 끝냈다: 끝까지 이어진 아이콘과 사람이 맞다고 한 이름을 남긴다. 눌러 보고 돌아 나온 것은 버린다 */
  kept(): void {
    const { used, yes } = this;
    if (used && !yes.has(used.mark.all)) yes.set(used.mark.all, used);
    for (const label of yes.values())
      this.learn({ ...label, chatId: this.ctx.chat ?? null, at: new Date().toISOString() });
  }
}
