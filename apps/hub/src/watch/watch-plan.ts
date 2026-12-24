// 지켜보기 하나의 모양과 까닭들 (V5b, docs/허브.md 5z-3장)

export type WatchPhase = 'watching' | 'heard' | 'drafted' | 'sending';
export type PauseReason =
  | 'paused'
  | 'minimized'
  | 'other_site'
  | 'other_chat'
  | 'scrolled'
  | 'unreadable';
export type EndReason =
  | 'person'
  | 'moda'
  | 'halted'
  | 'app_closed'
  | 'time'
  | 'max'
  | 'reads'
  | 'window_gone'
  | 'no_grant'
  | 'group'
  | 'unseen'
  | 'gone'
  | 'refused';

export interface WatchPlan {
  readonly id: string;
  readonly app: string;
  readonly partner: string;
  /** 지켜보는 창 */
  readonly window: string;
  /** 브라우저 창이면 그 사이트 (호스트). 다른 사이트로 가면 찍지 않는다 */
  readonly site: string | null;
  readonly max: number;
  readonly until: number;
}

export interface Draft {
  readonly id: string;
  readonly text: string;
  readonly error: string | null;
}

/** 보낸 결과: 대화창에 떴다 · 보냈는지 모른다 · 보내지 못했다 */
export type SendResult = { readonly state: 'seen' | 'unseen' } | { state: 'failed'; why: string };

/** 보내지 못한 까닭 (앱 카드) */
export const PAUSED: Readonly<Record<PauseReason, string>> = {
  paused: '이 컴퓨터가 멈춰 있어요. 멈춤을 풀고 다시 보내세요',
  minimized: '메신저 창이 최소화돼 있어요. 창을 열고 다시 보내세요',
  other_site: '브라우저가 다른 탭을 보고 있어요. 메신저 탭을 열고 다시 보내세요',
  other_chat: '다른 대화가 열려 있어요. 그 대화를 열고 다시 보내세요',
  scrolled: '대화가 위로 올라가 있어요. 맨 아래로 내리고 다시 보내세요',
  unreadable: '대화창을 읽지 못했어요. 잠시 뒤 다시 보내세요',
};
