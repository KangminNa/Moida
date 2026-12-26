import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

/** O.D 설정 (V2): 보이기 · 생각 보이기 · 일이 없을 때도 두기(5p-2). 이 컴퓨터에 하나 */
export interface BuddyChoice {
  readonly show: boolean;
  readonly thoughts: boolean;
  readonly stay: boolean;
}

/** 앱 화면이 보낸 것에서 바꿀 설정만 */
export function readChoice(msg: Readonly<Record<string, unknown>>): Partial<BuddyChoice> {
  const on = (k: keyof BuddyChoice) => (typeof msg[k] === 'boolean' ? { [k]: msg[k] } : {});
  return { ...on('show'), ...on('thoughts'), ...on('stay') };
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
      };
    } catch {
      return { show: true, thoughts: true, stay: true };
    }
  }

  write(choice: BuddyChoice): void {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(choice));
  }
}
