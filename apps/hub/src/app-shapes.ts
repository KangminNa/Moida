// 앱 화면과 core 사이의 작은 모양들 (app-bridge.ts)

/** 이 컴퓨터의 준비 (T4): 브라우저를 찾았나 · 데스크톱 손가락이 있나 · 빠른 모델은 어디서 (이 컴퓨터 · 서버 · 없음) */
export interface HubReady {
  readonly desktop: boolean;
  readonly l2: 'local' | 'server' | 'none';
}

/** 로그인 상태: 열쇠 없음 · 브라우저에서 승인 기다림 · 붙음 */
export type LoginState = 'needed' | 'waiting' | 'done';

export interface AppBridgeOptions {
  /** 확인 창에 실을 지금 화면 (Hands.thumb) */
  readonly thumb?: () => Promise<string | null>;
  /** 웹의 이 컴퓨터 화면 주소 (hubId가 있을 때) */
  readonly web?: (hubId: string) => string;
  readonly confirmMs?: number;
}
