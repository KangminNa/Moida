import type { Share, ShareAsk } from './guest';
import type { Grant, GrantWait, Hand } from './permits';

/** 서버와의 연결의 지금 모습 (앱 화면의 머리 · 권한 탭) */
export interface HubStatus {
  readonly name: string;
  readonly connected: boolean;
  readonly hubId: string | null;
  readonly paused: boolean;
  readonly running: number;
  /** 연결을 받지 않은 까닭 (refused) */
  readonly refused: string | null;
  /** 이 컴퓨터에 있는 손 */
  readonly hands: readonly Hand[];
  readonly grants: readonly Grant[];
  /** 이 컴퓨터에서 허용하기를 기다리는 권한 (5z-4장) */
  readonly waits: readonly GrantWait[];
  /** 팀 사람에게 준 허락 · 답을 기다리는 요청 (O5b) */
  readonly shares: readonly Share[];
  readonly asks: readonly ShareAsk[];
}
