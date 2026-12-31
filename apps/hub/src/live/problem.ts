import type { Step } from './step-tape';

/** 코드의 자리. file은 이 컴퓨터의 절대 경로, 줄을 모르면 null */
export interface Place {
  readonly file: string;
  readonly line: number | null;
}

/** 던져진 오류 · 콘솔 오류 · 실패한 요청 · JSON 자리에 온 HTML */
export type ProblemKind = 'throw' | 'console' | 'net' | 'json';

/** 페이지에서 난 것 하나 (아직 어디서 났는지 모른다) */
export interface Heard {
  readonly kind: ProblemKind;
  readonly text: string;
  /** 고친 뒤 같은 것이 또 났는지 견주는 이름 */
  readonly key: string;
  /** 빌드하지 못해 났다: 무엇을 눌렀는지와 상관없이 페이지를 다시 열면 알 수 있다 */
  readonly build: boolean;
  /** 어디서 났는지 찾는다. 실제 코드의 자리만 */
  readonly places: () => Promise<readonly Place[]>;
}

/**
 * found: 났다 · again: 고치고 다시 눌러 봤는데 또 난다 · fixed: 다시 눌러 보니 나지 않는다 ·
 * unsure: 같은 순서로 누르지 못해 모른다
 */
export type ProblemState = 'found' | 'again' | 'fixed' | 'unsure';

export interface Problem {
  readonly id: number;
  readonly kind: ProblemKind;
  readonly text: string;
  readonly key: string;
  /** 이 페이지를 열고 이 순서로 하면 난다 */
  readonly path: string;
  readonly steps: readonly Step[];
  /** 순서가 길어 다 적지 못했다 */
  readonly long: boolean;
  readonly at: string;
  places: readonly Place[];
  count: number;
  state: ProblemState;
  /** 왜 났는지 Moda가 적은 한 줄 */
  why: string | null;
  /** 고치기 전 · 고친 뒤의 작은 사진 (jpeg base64) */
  before: string | null;
  after: string | null;
  /** 모르는 까닭 */
  stuck: string | null;
  /** Moda에게 알렸다 */
  told: boolean;
}

const READING =
  /^TypeError: Cannot (read|set) propert(?:y|ies) of (undefined|null)(?: \((?:reading|setting) '([^']+)'\))?/;
const NOT_FN = /^TypeError: (.{1,60}?) is not a function/;
const NO_NAME = /^ReferenceError: (.{1,60}?) is not defined/;

/** 사람이 읽는 제목. 모르는 모양이면 그대로 */
export function titleOf({ kind, text }: Pick<Problem, 'kind' | 'text'>): string {
  if (kind === 'net' || kind === 'json') return text;
  const read = READING.exec(text);
  if (read?.[3])
    return `${read[3]} ${read[1] === 'set' ? '넣기' : '읽기'} 실패 · 앞의 값이 ${read[2]}예요`;
  const fn = NOT_FN.exec(text);
  if (fn) return `${fn[1]} 부르기 실패 · 함수가 아니에요`;
  const name = NO_NAME.exec(text);
  if (name) return `${name[1]} 찾기 실패 · 없는 이름이에요`;
  return text.replace(/^(Uncaught )?Error: /, '');
}

/** 언제 나는가: 마지막에 누른 것의 이름. 열기만 해도 나면 null */
export function whenOf(steps: readonly Step[]): string | null {
  const last = steps.at(-1);
  if (!last) return null;
  if (last.kind === 'key') return `${last.key} 키`;
  return last.name || '이름 없는 것';
}
