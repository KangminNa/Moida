import type { Condition } from './hands';
import type { Hand, ScriptScope } from './permits';

// Moda가 쓴 스크립트 (docs/허브.md 2장, protocol.v1.json의 $defs/script). 서버가 이미 모양을 봤지만
// 허브도 받을 때 스키마로 다시 본다 (Protocol.readDown)

export interface ExactStepSpec {
  readonly kind: 'exact';
  readonly hand: Hand;
  readonly verb: string;
  readonly args?: Readonly<Record<string, unknown>>;
  readonly expect?: Condition;
}

export interface IntentStepSpec {
  readonly kind: 'intent';
  readonly text: string;
  readonly expect?: Condition;
}

export type StepSpec = ExactStepSpec | IntentStepSpec;

export interface ScriptSpec {
  readonly goal: string;
  readonly scope: ScriptScope;
  readonly steps: readonly StepSpec[];
  readonly success?: Condition;
  readonly limits: {
    readonly seconds: number;
    readonly retries: number;
    readonly l2_turns: number;
  };
  /** 배경 창 모드 (docs/허브.md 5i). 없으면 auto */
  readonly background?: 'auto' | 'on' | 'off';
}

/** 스크립트가 끝난 모습 (script.end의 data.status) */
export type EndStatus = 'done' | 'failed' | 'stopped';

/** 사건 하나 (서버의 script_events kind) */
export type RunEventKind =
  | 'step.start'
  | 'step.done'
  | 'step.fail'
  | 'l2.turn'
  | 'escalate'
  | 'script.end'
  | 'queued'
  | 'confirm.wait'
  | 'confirm.done';

/** 사건을 서버에 보내는 곳 (HubLink가 봉투로 싼다) */
export type Emit = (
  kind: RunEventKind,
  data: Readonly<Record<string, unknown>>,
  result?: unknown,
) => void;

/** 사건 data를 서버 한도(2KB) 안으로: 긴 글은 자른다 */
export function brief(value: unknown, max = 300): unknown {
  if (typeof value === 'string') return value.length > max ? `${value.slice(0, max)}…` : value;
  const text = JSON.stringify(value) ?? '';
  return text.length > max ? `${text.slice(0, max)}…` : value;
}
