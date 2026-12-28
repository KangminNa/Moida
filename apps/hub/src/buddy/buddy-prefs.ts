import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** 빠른 입력의 단축키 (5p-5). 잡는 것은 껍데기(tauri/src/keys.rs)다 */
const BAR_KEYS = ['alt-space', 'ctrl-shift-space', 'off'] as const;
export type BarKey = (typeof BAR_KEYS)[number];
const barKey = (raw: unknown): BarKey | null => BAR_KEYS.find((k) => k === raw) ?? null;

/** O.D 설정 (V2): 보이기 · 생각 보이기 · 일이 없을 때도 두기(5p-2) · 빠른 입력의 단축키(5p-5). 이 컴퓨터에 하나 */
export interface BuddyChoice {
  readonly show: boolean;
  readonly thoughts: boolean;
  readonly stay: boolean;
  readonly bar: BarKey;
}

/** 앱 화면이 보낸 것에서 바꿀 설정만 */
export function readChoice(msg: Readonly<Record<string, unknown>>): Partial<BuddyChoice> {
  const on = (k: 'show' | 'thoughts' | 'stay') =>
    typeof msg[k] === 'boolean' ? { [k]: msg[k] } : {};
  const bar = barKey(msg.bar);
  return { ...on('show'), ...on('thoughts'), ...on('stay'), ...(bar ? { bar } : {}) };
}

// 읽지 못하면 모두 켠 것으로 본다. 서버 · 웹은 바꾸지 못한다
export class BuddyPrefs {
  constructor(private readonly path: string) {}

  read(): BuddyChoice {
    try {
      const got = JSON.parse(readFileSync(this.path, 'utf8')) as Record<string, unknown>;
      return {
        show: got.show !== false,
        thoughts: got.thoughts !== false,
        stay: got.stay !== false,
        bar: barKey(got.bar) ?? 'alt-space',
      };
    } catch {
      return { show: true, thoughts: true, stay: true, bar: 'alt-space' };
    }
  }

  write(choice: BuddyChoice): void {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(choice));
  }
}
