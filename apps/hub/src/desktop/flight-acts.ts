import { HandError, type VerbContext } from '../hands';
import type { DeskClient } from './desk-client';
import type { DeskNames } from './desk-names';
import type { DeskNotes } from './desk-notes';
import type { DeskOpen } from './desk-open';
import type { DeskOverview } from './desk-overview';
import { DeskPolicy } from './desk-policy';
import type { DeskQuiet } from './desk-quiet';
import type { DeskSeat } from './desk-seat';
import type { DeskShelf } from './desk-shelf';
import type { DeskSight } from './desk-sight';
import { DeskTouch, type TouchKind } from './desk-touch';
import type { DeskWindow } from './desk-watch';
import type { DeskWays } from './desk-ways';
import { FlightPlace } from './flight-place';
import type { Box, PilotAct } from './pilot-answer';
import type { PilotReading } from './pilot-reading';

// desktop.do의 동작 하나하나 (V1, docs/허브.md 5m장): 누르기 · 글 · 키 · 보내기와, 그 앞에 사람에게 묻는 것. 차례는 desk-flight.ts

/** 확인 창이 닫히고 하던 창이 돌아올 때까지 (ms) */
const BACK_MS = 200;

export interface FlightParts {
  readonly desk: DeskClient;
  readonly sight: DeskSight;
  readonly touch: DeskTouch;
  readonly names: DeskNames;
  readonly overview: DeskOverview;
  readonly shelf: DeskShelf;
  readonly notes: DeskNotes;
  readonly quiet: DeskQuiet;
  readonly seat: DeskSeat;
  readonly opener: DeskOpen;
  readonly ways: DeskWays;
  readonly wait: (ms: number) => Promise<unknown>;
  readonly attach: (w: DeskWindow) => void;
  readonly now: () => number;
}

export class FlightActs {
  /** 하던 창: 글 · 키는 여기로 간다. 사람이 다른 창을 앞으로 가져와도 돌아온다 */
  home: DeskWindow | null = null;
  /** 모델이 크게 보자고 한 부분. 다음 차례에 함께 보낸다 (V5a) */
  part: Box | null = null;
  /** 마지막으로 친 글 (확인 창에 보일 진짜 글, 검색 Enter인지) */
  private typed = '';
  /** 사람이 허락한 보내기. 보낸 뒤 화면이 바뀌면 지운다 */
  private readonly approved = new Set<string>();
  /** 치지 않은 글이라 한 번 되돌린 보내기 */
  private readonly unsure = new Set<string>();

  constructor(
    private readonly p: FlightParts,
    private readonly ctx: VerbContext,
    private readonly reading: PilotReading,
    /** 앞에서 하는가 뒤에서 하는가 (5i-3장) */
    private readonly place: FlightPlace,
  ) {}

  /** 화면이 바뀌었다: 앞의 허락은 다 썼다 */
  moved(): void {
    this.approved.clear();
  }

  /** 일하는 창이 정해졌다 */
  settleOn(w: DeskWindow): void {
    this.home = w;
    this.p.attach(w);
  }

  /** 하던 창을 다시 앞으로 (뒤에서 하는 중이면 그대로) */
  async back(): Promise<void> {
    if (!this.home || (await this.place.on())) return;
    await this.p.desk
      .call('focus', { window: this.home.window }, this.ctx.signal)
      .catch(() => null);
    await this.p.wait(BACK_MS);
  }

  /** 동작 하나. 뒤에서 못 하면 묻고 앞에서 다시 한다 */
  async one(act: PilotAct): Promise<string> {
    try {
      return await this.act(act);
    } catch (error) {
      await this.place.acted(error, this.home);
      await this.back();
      return this.act(act);
    }
  }

  /** 돌려주는 것은 누른 자리의 접근성 이름 (누르기가 아니거나 이름이 없으면 빈 글자) */
  private async act(act: PilotAct): Promise<string> {
    if (act.kind !== 'click' && act.kind !== 'press') {
      await this.other(act);
      return '';
    }
    const asked = await this.outgoing(act.on);
    this.typed = '';
    if (act.kind !== 'press') return (await this.touch(act, 'click', asked)).name;
    const w = await this.front();
    const node = await this.p.names.find(w, act.on, act.row || null, this.ctx.signal);
    await this.p.touch.named(node.ref, act.on, w, this.ctx, await this.place.on());
    return act.on;
  }

  private async other(act: Exclude<PilotAct, { kind: 'click' | 'press' }>): Promise<void> {
    const { ctx, p } = this;
    switch (act.kind) {
      case 'double':
      case 'scroll':
        if (act.kind === 'double') this.typed = '';
        await this.touch(act, act.kind);
        return;
      case 'wait':
        await p.wait(act.ms);
        return;
      case 'zoom':
        this.part = p.sight.part(act.box);
        return;
      case 'tab':
      case 'open':
        this.typed = '';
        if (act.kind === 'open') await this.place.entering(act.app);
        return this.settleOn(await p.shelf.to(act, ctx));
      case 'type': {
        const w = await this.front();
        await p.touch.site(w, ctx);
        if (await this.place.on()) {
          // Windows는 뒤에 있는 창에 줄바꿈만 따로 보내지 못한다 (Enter로 받는 앱은 그 앞까지 보낸다). 앞에서 친다
          if (/[\r\n]/.test(act.text) && process.platform === 'win32')
            throw new HandError('needs_front', '여러 줄은 앞에서만 칠 수 있어요');
          const args = { ...FlightPlace.only(w), text: act.text };
          await p.desk.call('text', args, ctx.signal);
          this.typed += act.text;
          return;
        }
        // 줄바꿈의 Enter는 보내기가 될 수 있다: 메신저 · 편집기가 함께 쓰는 Shift+Enter로 줄만 바꾼다
        for (const [i, line] of act.text.replace(/\r\n/g, '\n').split('\n').entries()) {
          if (i > 0) await p.desk.call('keys', { keys: 'shift+enter' }, ctx.signal);
          if (line) await p.desk.call('text', { text: line }, ctx.signal);
        }
        this.typed += act.text;
        return;
      }
      case 'key':
        return this.key(act.key, act.why);
      case 'send': {
        // 확인 창에는 모델의 말이 아니라 방금 친 진짜 글을 보인다
        const text = this.typed || act.text;
        const key = `${act.to}\n${text}`;
        if (!act.at) await this.place.takes('enter', await this.front(), this.typed !== '');
        if (!this.approved.has(key)) {
          // 치지 않은 글: 칸이 비었거나 다른 글이 있을 수 있다. 한 번 되돌리고, 그래도 보내면 그 사실을 함께 묻는다
          const blind = !this.typed && act.text !== '';
          if (blind && !this.unsure.has(key)) {
            this.unsure.add(key);
            throw new HandError(
              'not_found',
              '방금 친 글이 없어 보내지 않았습니다. 칸이 비어 있으면 type으로 쓴 뒤 보내고, 그 글이 이미 들어 있으면 그대로 다시 보내세요',
            );
          }
          const note = blind ? ' (앱이 친 글이 아니에요. 칸의 글을 확인하세요)' : '';
          if (
            (blind || !ctx.sends?.(act.to, text)) &&
            !(await ctx.ask(`${act.to || '지금 창'}에 보내기: ${text}${note}`))
          )
            throw new HandError('declined', '보내기를 거절했어요');
          this.approved.add(key);
        }
        if (act.at) await this.touch(act.at, 'click', true);
        else await this.press('enter');
        this.reading.sent(act.to, text);
        this.typed = '';
      }
    }
  }

  /** 글을 친 뒤 답장 · 등록 같은 단추를 누르면 그 글이 나간다. 물었으면 true */
  private async outgoing(on: string): Promise<boolean> {
    if (!this.typed || !DeskPolicy.outgoing(on)) return false;
    const what = `"${on}" 누르기: ${this.typed}`;
    if (this.approved.has(what)) return true;
    if (!(await this.ctx.ask(what))) throw new HandError('declined', `"${on}"를 거절했어요`);
    this.approved.add(what);
    return true;
  }

  private async key(raw: string, why: string): Promise<void> {
    const key = DeskPolicy.key(raw);
    if (!key) throw new HandError('not_found', `모르는 키예요: ${raw}`);
    const w = await this.front();
    await this.place.takes(key, w, this.typed !== '');
    const search = key === 'enter' && DeskTouch.searching(why, this.typed, w.app);
    if (
      key === 'enter' &&
      why === 'search' &&
      DeskTouch.chats(w.app) &&
      !this.unsure.has('search')
    ) {
      this.unsure.add('search');
      throw new HandError(
        'not_found',
        '메신저 · 메일에서는 Enter가 보내기일 수 있어 누르지 않았습니다. 찾은 결과의 줄을 누르세요. 그래도 Enter가 필요하면 같은 명령을 다시 내세요',
      );
    }
    // 글을 치던 중이 아니면 고른 파일을 지우거나 고른 단추를 누른다
    const blind = DeskPolicy.blindKey(key) && !this.typed;
    if ((blind || (DeskPolicy.riskyKey(key) && !search)) && !this.approved.has(key)) {
      const what = key === 'enter' && this.typed ? `Enter 누르기: ${this.typed}` : `${key} 키`;
      if (!(await this.ctx.ask(`${what} (보내기 · 지우기일 수 있어요)`)))
        throw new HandError('declined', `${key}를 거절했어요`);
      this.approved.add(key);
    }
    await this.press(key);
    this.approved.delete(key);
    if (key === 'enter') this.typed = '';
  }

  private async press(key: string): Promise<void> {
    const w = await this.front();
    await this.p.touch.site(w, this.ctx);
    const only = FlightPlace.only((await this.place.on()) ? w : null);
    await this.p.desk.call('keys', { ...only, keys: key }, this.ctx.signal);
  }

  private async touch(
    spot: { readonly x: number; readonly y: number },
    kind: TouchKind,
    asked = false,
  ) {
    return this.p.touch.at(spot, kind, this.ctx, asked, await this.place.behind(this.home));
  }

  /** 글 · 키가 갈 창. 사람이 다른 앱을 앞으로 가져왔으면 하던 창으로 돌아온다 */
  private async front(): Promise<DeskWindow> {
    const behind = await this.place.behind(this.home);
    if (behind) return behind;
    const read = async () =>
      (await this.p.desk.call('front', {}, this.ctx.signal)) as DeskWindow | null;
    let w = await read();
    if (this.home && w?.app !== this.home.app) {
      await this.back();
      w = await read();
    }
    if (!w) throw new HandError('not_found', '앞에 있는 창이 없어요');
    if (DeskPolicy.blocked(w.app, w.bundle) || !this.ctx.allows(w.app, 'write'))
      throw new HandError('out_of_scope', `${w.app}은 다룰 수 없는 창이에요`);
    return w;
  }
}
