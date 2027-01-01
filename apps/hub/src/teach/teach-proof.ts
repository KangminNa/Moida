import { DeskPolicy } from '../desktop/desk-policy';
import { doneIn, FRESH_MAX, lineKey, plainLines, WROTE } from '../page/done-lines';
import type { Proof } from '../routine-book';
import { markOf } from './teach-page';

// 보여 준 일이 끝난 모습 (docs/허브.md 8r-2장). 마지막에 누른 뒤 나온 결과 글("임시 보관했습니다")을 두었다가, 다음에 같은 글이
// 나오면 앱이 끝낸다. 사람이 쓴 글은 지문으로 가린다

/** 사람이 끝까지 한 것을 본 것은 모델이 두 번 확인한 것과 같다 (flight-proof.ts) */
const SURE = 2;

export class TeachProof {
  /** 마지막으로 누르기 앞의 줄 */
  private were: ReadonlySet<string> = new Set();
  /** 마지막에 한 것이 결과를 볼 만한 누르기다 */
  private open = false;
  private readonly fresh = new Set<string>();
  private done: readonly string[] = [];

  /** 쓴 글의 길이 → 지문들 */
  constructor(private readonly marks: ReadonlyMap<number, ReadonlySet<number>>) {}

  before(lines: readonly string[]): void {
    this.were = this.plain(lines);
  }

  /** 하나를 했다. name은 누른 것의 이름, 누르기가 아니면 null */
  did(name: string | null): void {
    this.open = !!name && !DeskPolicy.riskyName(name) && !DeskPolicy.outgoing(name);
    this.fresh.clear();
    this.done = [];
  }

  /** 페이지를 다시 읽었다. 잠깐 떴다 사라지는 글도 본다 */
  look(lines: readonly string[]): void {
    if (!this.open) return;
    const fresh = [...this.plain(lines)].filter((l) => !this.were.has(l));
    for (const l of fresh) this.fresh.add(l);
    const done = doneIn(fresh);
    if (done.length > 0) this.done = done;
  }

  end(): Proof | null {
    const { done, fresh } = this;
    if (!this.open || done.length === 0 || fresh.size > FRESH_MAX) return null;
    return { lines: done, seen: [...fresh].map(lineKey), n: SURE };
  }

  private plain(lines: readonly string[]): ReadonlySet<string> {
    return plainLines(lines, (line) => this.hide(line));
  }

  /** 긴 글부터 가린다 */
  private hide(line: string): string {
    let out = line;
    for (const length of [...this.marks.keys()].sort((a, b) => b - a)) {
      if (length < 2) continue;
      for (let i = 0; i + length <= out.length; i++)
        if (this.marks.get(length)?.has(markOf(out.slice(i, i + length))))
          out = out.slice(0, i) + WROTE + out.slice(i + length);
    }
    return out;
  }
}
