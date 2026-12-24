import type { PilotAct } from './pilot-answer';

/** 자취의 동작 하나 */
export interface TrailAct {
  readonly kind: string;
  readonly key?: string;
  readonly on?: string;
  /** 창에서 그 자리 (왼쪽 위 …). 좌표는 보내지 않는다 (V5c) */
  readonly where?: string;
  readonly failed?: string;
}

const HIDDEN = '[가림]';
const TEXT_MAX = 80;
export const ACTS_MAX = 6;
/** 메일 주소 · 전화나 계좌 같은 긴 번호 */
const PERSONAL = [/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, /\d(?:[\d -]{4,})\d/g];

// 서버로 보내는 자취에서 친 글과 받는 사람을 뺀다 (V3b, docs/허브.md 5r장). 친 글은 글자 수도 보내지 않는다.
// 모델의 말과 누른 자리의 이름에 같은 글이 나오면 그 부분을 가린다. 두 번 누른 줄은 대개 사람 · 파일의 이름이라 이름째 뺀다
export class TrailMask {
  private readonly words: readonly string[];

  constructor(acts: readonly PilotAct[]) {
    const words = new Set<string>();
    for (const a of acts) {
      const said = a.kind === 'type' ? [a.text] : a.kind === 'send' ? [a.to, a.text] : [];
      for (const text of said)
        for (const word of [text.replace(/\s+/g, ' '), ...text.split(/[\s,.:;!?'"()[\]]+/)])
          if (word.trim().length >= 2) words.add(word.trim().toLowerCase());
    }
    // 긴 것부터: 짧은 낱말이 먼저 가려 긴 글의 나머지가 남지 않게
    this.words = [...words].sort((a, b) => b.length - a.length);
  }

  text(raw: string): string {
    let out = PERSONAL.reduce((text, find) => text.replace(find, HIDDEN), raw);
    for (const word of this.words) {
      const find = new RegExp(word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
      out = out.replace(find, HIDDEN);
    }
    return out.slice(0, TEXT_MAX);
  }

  /** failed는 마지막 동작의 것, where는 동작마다의 자리 */
  acts(
    acts: readonly PilotAct[],
    failed: string | null,
    where: readonly (string | null)[] = [],
  ): TrailAct[] {
    return acts.slice(0, ACTS_MAX).map((a, i, all) => ({
      ...this.act(a),
      ...(where[i] ? { where: where[i] } : {}),
      ...(failed && i === all.length - 1 ? { failed } : {}),
    }));
  }

  private act(a: PilotAct): TrailAct {
    switch (a.kind) {
      case 'click':
        return a.on ? { kind: a.kind, on: this.text(a.on) } : { kind: a.kind };
      case 'press':
        return { kind: 'click', on: this.text(a.on) };
      case 'key':
        // 글자 하나는 친 글이다
        return a.key.length > 1 ? { kind: a.kind, key: a.key.slice(0, 40) } : { kind: a.kind };
      case 'open':
        return { kind: a.kind, on: this.text(a.app) };
      case 'send':
        return { kind: a.kind, key: a.at ? 'click' : 'enter' };
      default:
        return { kind: a.kind };
    }
  }
}
