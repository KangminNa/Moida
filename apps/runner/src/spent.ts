import type { Json } from './json';

/** 일 하나에 걸린 시간 (ms). 앱의 대화에 보인다 (docs/허브.md 5e장) */
export interface Spent {
  /** 시작하기 전: 길 고르기 · 지난 세션 찾기 */
  readonly ready?: number;
  readonly moda?: number;
  /** 앱의 빠른 모델이 화면을 보고 생각함 */
  readonly screen?: number;
  readonly hands?: number;
  /** 사람의 답을 기다림 */
  readonly person?: number;
}

export const NO_SPENT: Spent = {};

/** hub_do의 결과에서: 화면을 보고 생각한 시간과 사람을 기다린 시간 */
export function screenSpent(result: Json | null): { screen: number; person: number } {
  const ms = result?.list('outputs')[0]?.child('ms');
  const of = (key: string) => {
    const n = ms?.field(key);
    return typeof n === 'number' && n > 0 ? n : 0;
  };
  return { screen: of('look') + of('think'), person: of('person') };
}
