import { HandError, type VerbContext } from '../hands';
import type { DeskAim } from './desk-aim';
import type { DeskClient } from './desk-client';
import { DeskEffect } from './desk-effect';
import { DeskPolicy } from './desk-policy';
import { DeskQuiet } from './desk-quiet';
import { DeskTarget } from './desk-target';
import { DeskTree } from './desk-tree';
import type { DeskWatch, DeskWindow } from './desk-watch';

// 글 넣기 · 키 누르기 (desktop-hand.ts의 type · key). 대상을 준 글 칸은 내용을 바꾸고, 대상이 없으면 지금 커서 자리에 친다.
// 배경 창 모드(5i)에서는 글 칸의 내용 바꾸기와, 방금 손댄 칸에 키 하나 보내기만 한다 (Windows. macOS는 손가락이 needs_front로 답한다)

type Args = Readonly<Record<string, unknown>>;

export class DeskType {
  constructor(
    private readonly desk: DeskClient,
    private readonly target: DeskTarget,
    private readonly effect: DeskEffect,
    private readonly aim: DeskAim,
    private readonly watch: DeskWatch,
  ) {}

  async type(w: DeskWindow, args: Args, ctx: VerbContext, quiet: boolean): Promise<unknown> {
    if (typeof args.text !== 'string') throw new HandError('not_found', 'text가 없어요');
    const text = args.text;
    // text는 쓸 글이라 대상 찾기에 쓰지 않는다
    const { text: _, ...target } = args;
    const node = DeskTarget.has(target) ? await this.target.pick(w, target, ctx.signal) : null;
    if (node?.secure)
      throw new HandError('secure', '비밀 칸이에요. 그 컴퓨터에서 사람이 넣어야 해요');
    const submit = args.submit === true;
    // 배경 창 모드: 글 칸에만. macOS는 뒤에 있는 창에 Enter를 보내지 못한다
    if (quiet && (node?.role !== 'textbox' || (submit && process.platform === 'darwin')))
      throw DeskQuiet.front(node ? `${node.role}에 치기 · Enter` : '대상 없이 치기');
    if (text.includes('\n') || submit) {
      if (!(await ctx.ask(`"${w.app}"에 쓰고 Enter (보내기일 수 있어요): ${text}`)))
        throw new HandError('declined', 'Enter를 거절했어요');
      if (node) await this.target.again(w, target, node, ctx.signal);
    }
    await this.effect.mark(w, ctx.signal, !node);
    const put = async (): Promise<unknown> => {
      if (node?.role === 'textbox') {
        const act = { ref: node.ref, do: 'set', value: text, ...(quiet ? { quiet } : {}) };
        return this.desk.call('act', act, ctx.signal);
      }
      if (node) await this.desk.call('act', { ref: node.ref, do: 'focus' }, ctx.signal);
      await this.watch.typed(w, ctx, () => this.desk.call('text', { text }, ctx.signal));
      return null;
    };
    const set = node
      ? await this.aim.around(node.ref, DeskTree.identity(node), ctx, put, quiet)
      : await put();
    if (submit) await this.keys(w, 'enter', ctx, quiet);
    return { ...(await this.effect.changed(w, ctx.signal)), ...DeskEffect.settled(set, text) };
  }

  async key(w: DeskWindow, args: Args, ctx: VerbContext, quiet: boolean): Promise<unknown> {
    const key = DeskPolicy.key(args.key);
    if (!key) throw new HandError('not_found', `모르는 키예요: ${String(args.key)}`);
    if (quiet && key.includes('+')) throw DeskQuiet.front('조합 키 누르기');
    const risky = DeskPolicy.riskyKey(key) || DeskPolicy.blindKey(key);
    if (risky && !(await ctx.ask(`${key} 키 (보내기 · 지우기일 수 있어요)`)))
      throw new HandError('declined', `${key}를 거절했어요`);
    await this.effect.mark(w, ctx.signal, true);
    await this.keys(w, key, ctx, quiet);
    return { app: w.app, ...(await this.effect.changed(w, ctx.signal)) };
  }

  /** 앞 창 모드는 앞에 있는 창에, 배경 창 모드는 방금 손댄 칸에만 */
  private async keys(w: DeskWindow, keys: string, ctx: VerbContext, quiet: boolean) {
    if (quiet) await this.desk.call('keys', { window: w.window, keys, quiet }, ctx.signal);
    else await this.watch.typed(w, ctx, () => this.desk.call('keys', { keys }, ctx.signal));
  }
}
