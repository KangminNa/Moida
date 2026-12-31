import { randomUUID } from 'node:crypto';
import type { AiChild } from './ai-process';
import type { AiStream } from './ai-tool';

/** 일하는 중에 온 말 하나 (report_progress의 답 say). n은 서버가 매긴 번호 */
export interface Say {
  readonly n: number;
  readonly text: string;
  /** 함께 붙인 사진 (결과물 id · 이름) */
  readonly photos?: readonly { readonly id: string; readonly title: string }[];
}

/** AI에게 줄 모양의 말. photos: 지시에 붙일 파일의 절대 경로 (파일을 읽는 AI면 글에 적고 비운다) */
export interface Worded {
  readonly text: string;
  readonly photos?: readonly string[];
}

/** 그 말을 AI에게 줄 모양으로. 사진이 있으면 받을 때까지 기다린다 */
export type SayWords = (say: Say) => Worded | Promise<Worded>;

/**
 * 일하는 중에 온 사람의 말을 도는 AI에게 주고 읽었는지 본다 (이어서 말하기, 2026-12-29). 실행마다 하나.
 *   받음   report_progress의 답 say. 읽었다고 알릴 때까지 답마다 다시 오므로 번호로 한 번만 받는다
 *   줌     떠 있는 CLI의 표준 입력에 한 줄 (열린 입력으로 띄운 CLI만). AI는 하던 도구가 끝나면 다음 생각에서 읽는다
 *   읽음   CLI가 그 말을 되돌려 알릴 때 (AiStream.takeRead) → 다음 보고의 heard
 *   닫음   답이 나왔고 읽지 않은 말이 없으면 입력을 닫는다: CLI가 끝난다. 닫은 뒤에 온 말은 주지도 알리지도 않는다
 *          (서버가 따로 답하게 한다). 답 뒤에도 읽지 않은 말이 있으면 CLI가 이어서 한 번 더 답한다
 */
export class RunInbox {
  /** 답이 나온 뒤 읽지 않은 말을 이만큼 기다린다. 그래도 읽지 않으면 닫는다 */
  static readonly UNREAD_MS = 30_000;

  private readonly known = new Set<number>();
  /** 아직 CLI에 주지 못한 말 */
  private waiting: Say[] = [];
  /** 준 말의 uuid → 번호. 읽으면 뺀다 */
  private readonly given = new Map<string, number>();
  /** 읽었지만 아직 서버에 알리지 않은 번호 */
  private read: number[] = [];
  private child: AiChild | null = null;
  private patience: NodeJS.Timeout | null = null;

  /** 틀 chat-say로 (JobPhotos.word) */
  private wrap: SayWords = ({ text }) => ({ text });
  /** 사진을 받는 중인 말이 있다: 뒤의 말도 기다린다 (보낸 차례를 지킨다) */
  private getting = false;

  /** prompted: 지시문에 이미 실린 말. AI가 뜨면 읽은 것이다 */
  constructor(private prompted: readonly number[] = []) {
    for (const n of prompted) this.known.add(n);
  }

  receive(says: readonly Say[]): void {
    for (const say of says) {
      if (this.known.has(say.n)) continue;
      this.known.add(say.n);
      this.waiting.push(say);
    }
    this.give();
  }

  /** 띄운 CLI. 띄우기 전(사진 받기 · 검사)에 온 말도 이때 준다 */
  attach(child: AiChild, wrap: SayWords): void {
    if (!child.open) return;
    this.child = child;
    this.wrap = wrap;
    this.give();
  }

  /** 출력 한 줄을 읽은 뒤 */
  follow(stream: AiStream): void {
    this.read.push(...this.prompted);
    this.prompted = [];
    for (const uuid of stream.takeRead?.() ?? []) {
      const n = this.given.get(uuid);
      if (n === undefined) continue;
      this.given.delete(uuid);
      this.read.push(n);
    }
    if (!stream.takeAnswered?.()) return;
    if (this.given.size === 0 && !this.getting) this.close();
    else this.patience ??= setTimeout(() => this.close(), RunInbox.UNREAD_MS).unref();
  }

  /** CLI가 끝났다 (스스로든 껐든). 읽지 않은 말은 알리지 않은 채로 둔다 */
  detach(): void {
    this.close();
    this.given.clear();
  }

  /** 다음 보고에 실을, 읽은 말의 번호 */
  takeRead(): readonly number[] {
    const read = this.read;
    this.read = [];
    return read;
  }

  get idle(): boolean {
    return this.read.length === 0;
  }

  private close(): void {
    if (this.patience) clearTimeout(this.patience);
    this.patience = null;
    this.child?.endInput();
    this.child = null;
  }

  private give(): void {
    while (this.child !== null && !this.getting) {
      const say = this.waiting[0];
      if (!say) return;
      const worded = this.wrap(say);
      if (worded instanceof Promise) void this.wait(worded.catch(() => ({ text: say.text })));
      else this.hand(worded);
    }
  }

  private async wait(worded: Promise<Worded>): Promise<void> {
    this.getting = true;
    const ready = await worded;
    this.getting = false;
    this.hand(ready);
    this.give();
  }

  /** 맨 앞의 말을 준다. 받는 사이 CLI가 끝났으면 남겨 둔다 (다시 띄우면 그때) */
  private hand({ text, photos }: Worded): void {
    if (this.child === null) return;
    const say = this.waiting.shift();
    if (!say) return;
    const uuid = randomUUID();
    this.given.set(uuid, say.n);
    this.child.say(text, uuid, photos);
  }
}
