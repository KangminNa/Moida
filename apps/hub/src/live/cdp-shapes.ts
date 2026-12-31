// Chrome이 준 소식의 모양 (docs/허브.md 5d-10장). 쓰는 칸만

export type Json = Readonly<Record<string, unknown>>;

export interface CallFrame {
  readonly scriptId: string;
  readonly url: string;
  readonly lineNumber: number;
  readonly columnNumber: number;
}

export interface Stack {
  readonly callFrames: readonly CallFrame[];
  /** 기다렸다 이어진 코드면 그 앞의 자리들 */
  readonly parent?: Stack;
}
