import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { confirmText } from '../confirm-text';
import type { AskedFrom, Confirm, ConfirmAnswer, ConfirmQuestion } from '../hands';
import type { LaterEnd, LaterPage, PageLater } from '../page/page-later';
import { ShellPolicy } from '../shell/shell-policy';

// 자리에 없을 때 멈춰 두기 (docs/허브.md 8r장). 이 컴퓨터의 Moda가 물은 확인 창에 아무도 답하지 않으면 실패로 끝내지 않고
// 여기에 둔다. 돌아온 사람이 누르면 한 번만 한다: 화면이 그대로면 그 단추를, 아니면 그 대화의 Moda가 다시 채우고
// 여느 때처럼 확인 창으로 묻는다. 휴대폰 · 웹 · 서버에서 누를 길은 없다 (원칙 7). 하루가 지나면 지운다

export interface HeldItem {
  readonly id: string;
  readonly chatId: string;
  readonly at: string;
  readonly title: string;
  readonly fields: readonly { readonly label: string; readonly value: string }[];
  /** 그 화면이 그대로 있으면 바로 누를 수 있다. 아니면 다시 채우고 묻는다 */
  readonly direct: boolean;
  readonly photo: string | null;
  /** send(보내기 직전) · unlock(화면이 잠겨 있어 하지 못했다. 잠금을 풀면 저절로 이어서 한다) */
  readonly kind: 'send' | 'unlock';
  /** 누르는 중 · 다시 채우는 중 · 눌렀는데 사람이 볼 것이 남음 (다시 누를 수 없다) */
  readonly state: 'held' | 'pressing' | 'again' | 'pressed';
  readonly error: string | null;
}

export interface HeldView {
  readonly items: readonly HeldItem[];
}

export interface HeldPress {
  readonly do: 'send' | 'open' | 'skip';
  readonly id: string;
}

type Saved = Omit<HeldItem, 'direct' | 'photo' | 'state'> & {
  /** 멈춘 일. 서버의 실행 기록은 처음 멈춘 일에 남는다 */
  readonly taskId: string;
  readonly page: LaterPage | null;
};

interface Kept {
  saved: Saved;
  photo: string | null;
  state: HeldItem['state'];
  /** 마지막으로 멈춘 일. 그 일이 끝난 것은 다시 채우던 일이 끝난 것이 아니다 */
  turn: string;
  /** 그 일이 끝났나. 도는 중에 이어서 시키면 그 일이 말만 읽고 끝날 수 있어 저절로 이을 때는 끝나기를 기다린다 */
  over: boolean;
}

const ENDED = ['done', 'failed', 'gone'];

export interface HeldNeeds {
  readonly file: string;
  /** 직접 연결이 없는 컴퓨터에는 없다 */
  readonly page: Pick<PageLater, 'press' | 'show'> | null;
  /** 서버의 실행 기록에 (MCP run_held). 스케줄이 맡긴 일이 아니면 서버가 적지 않는다 */
  readonly tell: (
    taskId: string,
    outcome: 'held' | 'done' | 'skipped',
    note: string,
    kind: HeldItem['kind'],
  ) => void;
  /** 그 대화에 이어서 시킨다. 보내지 못했으면 false */
  readonly say: (chatId: string, text: string) => Promise<boolean>;
  /** 다른 일이 화면을 쓰지 않는 사이에 */
  readonly alone: <T>(run: () => Promise<T>) => Promise<T>;
  readonly changed: (view: HeldView) => void;
  /** 잠긴 화면에는 물어볼 사람이 없다 */
  readonly locked?: () => Promise<boolean>;
}

const KEEP_MS = 24 * 3600_000;
const MAX = 20;
/** 누르기를 기다리는 시간 (ms) */
const PRESS_MS = 180_000;
const TOLD: Readonly<Record<Exclude<LaterEnd, 'changed'>, string>> = {
  sent: '',
  asks: '사이트가 한 번 더 물어요. 열린 화면에서 답해 주세요',
  refused: '눌렀지만 사이트가 받지 않았어요. 화면을 확인해 주세요',
  away: 'Chrome에 연결하지 못했어요. 아직 누르지 않았어요',
};

export class HeldSends {
  private readonly items = new Map<string, Kept>();

  constructor(private readonly needs: HeldNeeds) {
    for (const saved of HeldSends.read(needs.file))
      this.items.set(saved.id, {
        saved,
        photo: null,
        state: 'held',
        turn: saved.taskId,
        over: true,
      });
  }

  view(): HeldView {
    return {
      items: [...this.items.values()]
        .map(({ saved: { taskId: _, page, ...rest }, photo, state }) => ({
          ...rest,
          ...{ direct: page !== null, photo, state },
        }))
        .reverse(),
    };
  }

  /** 앱이 켜졌다 · 시간이 지났다 */
  open(): void {
    this.trim();
    this.show();
  }

  /** 로그아웃 */
  clear(): void {
    this.items.clear();
    rmSync(this.needs.file, { force: true });
    this.show();
  }

  /** 여느 확인 창에 멈춰 두기를 더한 것 */
  confirm(base: Confirm): Confirm {
    return {
      waitMs: base.waitMs,
      ask: (q, from) => this.ask(base, q, from),
      blocked: (from, goal) => this.blocked(from, goal),
    };
  }

  /** 화면이 잠겨 있지 않다: 잠겨서 못 한 일들을 이어서 시킨다. 보내지 못하면 다음에 또 본다 */
  unlocked(): void {
    this.trim();
    for (const kept of this.items.values())
      if (kept.over && kept.saved.kind === 'unlock' && kept.state === 'held' && !kept.saved.error)
        void this.again(kept);
  }

  /** 대화의 Moda가 끝났다: 다시 채우지 못하고 끝났으면 알린다 */
  heard(line: { chatId: string | null; taskId: string; state: string } | null): void {
    for (const kept of this.items.values()) {
      const ended = !line || (line.chatId === kept.saved.chatId && ENDED.includes(line.state));
      if (!ended) continue;
      const first = line?.taskId === kept.turn;
      kept.over ||= !line || first;
      if (kept.state !== 'again' || first) continue;
      if (kept.saved.kind === 'unlock' && line?.state === 'done') {
        this.end(kept, 'done', '잠금을 푼 뒤 이어서 했어요');
        continue;
      }
      this.fail(kept, '다시 하다가 멈췄어요. 대화에서 까닭을 볼 수 있어요');
    }
  }

  async press({ do: what, id }: HeldPress): Promise<void> {
    const kept = this.items.get(id);
    if (!kept || kept.state === 'pressing') return;
    if (what === 'skip')
      return this.end(kept, kept.state === 'pressed' ? null : 'skipped', '사람이 넘겼어요');
    if (what === 'open') return this.look(kept);
    if (kept.state !== 'held') return;
    const { page } = kept.saved;
    if (!page || !this.needs.page) return this.again(kept);
    this.become(kept, 'pressing');
    const end = await this.direct(page);
    if (!this.items.has(id)) return;
    if (end === 'changed') return this.again(kept);
    if (end === 'sent') return this.end(kept, 'done', '사람이 보냈어요');
    if (end === 'away') return this.fail(kept, TOLD.away);
    this.needs.tell(kept.saved.taskId, 'done', TOLD[end], 'send');
    void this.needs.page.show(page).catch(() => false);
    this.fail(kept, TOLD[end], 'pressed');
  }

  private async direct(page: LaterPage): Promise<LaterEnd> {
    try {
      return await this.needs.alone(
        async () =>
          (await this.needs.page?.press(page, AbortSignal.timeout(PRESS_MS))) ?? 'changed',
      );
    } catch {
      // 누르다가 끊겼다: 됐는지 모르니 사람이 본다
      return 'refused';
    }
  }

  private async look(kept: Kept): Promise<void> {
    const { page } = kept.saved;
    if (page && (await this.needs.page?.show(page).catch(() => false))) return;
    this.fail(kept, '그 화면이 닫혔어요. 이어서 하면 다시 채워요', kept.state);
  }

  /** 화면이 바뀌었거나 닫혔다: 같은 내용으로 다시 채우고, 보내기 앞에서 여느 확인 창으로 묻는다 */
  private async again(kept: Kept): Promise<void> {
    this.become(kept, 'again');
    const { chatId, title, kind } = kept.saved;
    const text =
      kind === 'unlock'
        ? '화면 잠금을 풀었어요. 앞에서 멈춘 일을 이어서 해 주세요.'
        : `자리에 돌아왔어요. 앞에서 멈춘 ${title}까지 같은 내용으로 다시 해 주세요.`;
    if (await this.needs.say(chatId, text).catch(() => false)) return;
    if (kind === 'unlock') this.become(kept, 'held');
    else this.fail(kept, '서버에 닿지 않아요. 아직 누르지 않았어요');
  }

  private async ask(
    base: Confirm,
    q: ConfirmQuestion,
    from?: AskedFrom,
  ): Promise<ConfirmAnswer | 'held'> {
    // 아이콘이 맞는지 묻는 것은 사람이 볼 때만 뜻이 있다
    const holds = from !== undefined && !q.detail?.icon;
    const locked = holds && (await this.needs.locked?.()) === true;
    const answer = locked ? 'timeout' : await base.ask(q, from);
    if (!holds) return answer;
    const waiting = [...this.items.values()].find(
      (k) => k.saved.chatId === from.chatId && k.state === 'again',
    );
    // 잠금을 풀고 이어서 하는 일은 묻는 것이 더 있을 수 있다: 다 끝나면 적는다
    if (waiting?.saved.kind === 'unlock' && answer !== 'timeout') return answer;
    if (answer === true && waiting) this.end(waiting, 'done', '사람이 보냈어요');
    if (answer === false && waiting) this.end(waiting, 'skipped', '사람이 넘겼어요');
    if (answer !== 'timeout') return answer;
    await this.hold(q, from, waiting ?? null);
    return 'held';
  }

  private blocked(from: AskedFrom, goal: string): void {
    const was = [...this.items.values()].find((k) => k.saved.chatId === from.chatId);
    // 보내기 앞에서 멈춘 것이 있으면 사람이 그것부터 본다
    if (was?.saved.kind === 'send') return;
    const title = ShellPolicy.oneLine(goal).slice(0, 120);
    this.put({ kind: 'unlock', title, fields: [], page: null }, from, was ?? null, null);
  }

  private async hold(q: ConfirmQuestion, from: AskedFrom, was: Kept | null): Promise<void> {
    const { photo = null, ...page } = q.later ?? {};
    const text = confirmText(q);
    const wrote = q.later?.wrote ?? [];
    const what = {
      kind: 'send',
      title: q.later ? `"${q.later.button}" 누르기` : text.title,
      fields:
        wrote.length > 0
          ? wrote.map((w) => ({ label: w.name, value: w.now || w.text }))
          : text.fields,
      page: q.later ? (page as LaterPage) : null,
    } as const;
    this.put(what, from, was, (await photo?.().catch(() => null)) ?? null);
  }

  private put(
    what: Pick<Saved, 'kind' | 'title' | 'fields' | 'page'>,
    from: AskedFrom,
    was: Kept | null,
    photo: string | null,
  ): void {
    const saved: Saved = {
      ...what,
      id: randomUUID(),
      chatId: from.chatId,
      taskId: was?.saved.taskId ?? from.taskId,
      at: new Date().toISOString(),
      error: null,
    };
    // 한 대화에서 새로 멈추면 앞의 것은 지난 화면이다
    for (const [id, k] of this.items) if (k.saved.chatId === from.chatId) this.items.delete(id);
    this.items.set(saved.id, { saved, photo, state: 'held', turn: from.taskId, over: false });
    const note = saved.kind === 'send' ? `${saved.title} 직전` : '화면이 잠겨 있어 기다려요';
    if (!was) this.needs.tell(saved.taskId, 'held', note, saved.kind);
    this.trim();
    this.save();
    this.show();
  }

  private end(kept: Kept, outcome: 'done' | 'skipped' | null, note: string): void {
    this.items.delete(kept.saved.id);
    if (outcome) this.needs.tell(kept.saved.taskId, outcome, note, kept.saved.kind);
    this.save();
    this.show();
  }

  private become(kept: Kept, state: HeldItem['state']): void {
    kept.state = state;
    kept.saved = { ...kept.saved, error: null };
    this.save();
    this.show();
  }

  private fail(kept: Kept, error: string, state: HeldItem['state'] = 'held'): void {
    kept.state = state;
    kept.saved = { ...kept.saved, error };
    this.save();
    this.show();
  }

  private trim(): void {
    const old = Date.now() - KEEP_MS;
    for (const [id, { saved }] of this.items)
      if (Date.parse(saved.at) < old || this.items.size > MAX) this.items.delete(id);
  }

  private show(): void {
    this.needs.changed(this.view());
  }

  /** 누르는 중이거나 누른 것은 적지 않는다: 앱이 꺼졌다 켜져도 두 번 누르지 않는다 */
  private save(): void {
    const { file } = this.needs;
    try {
      mkdirSync(dirname(file), { recursive: true });
      const kept = [...this.items.values()];
      const list = kept.filter((k) => !k.state.startsWith('press')).map((k) => k.saved);
      writeFileSync(`${file}.tmp`, JSON.stringify(list), { mode: 0o600 });
      renameSync(`${file}.tmp`, file);
    } catch (error) {
      console.warn(`허브: 멈춰 둔 일을 저장하지 못했어요 (${(error as Error).message})`);
    }
  }

  private static read(file: string): readonly Saved[] {
    try {
      const list = JSON.parse(readFileSync(file, 'utf8')) as unknown;
      return Array.isArray(list) ? (list as Saved[]) : [];
    } catch {
      return [];
    }
  }
}
