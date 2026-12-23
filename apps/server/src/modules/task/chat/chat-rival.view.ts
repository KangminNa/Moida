import type { TaskRow } from '../task.tables';

/** 후보 하나 (ChatRivalQuery가 채운다). 아직 만들지 않은 후보는 taskId가 null */
export interface RivalLine {
  readonly taskId: string | null;
  readonly name: string;
  readonly tool: string;
  readonly model: string;
  readonly status: string;
  readonly text: string;
  readonly error: string | null;
  /** 후보가 스스로 알린 테스트 결과 */
  readonly tests: string | null;
  readonly seconds: number | null;
  readonly tokens: number;
  readonly copy: string | null;
  readonly branch: string | null;
  readonly merge: string | null;
  readonly note: string | null;
}

/** 한 회차의 후보들 (O4b, docs/허브.md 5t) */
export class ChatRivalsView {
  constructor(
    private readonly turn: Readonly<TaskRow>,
    private readonly lines: readonly RivalLine[],
    private readonly picked: string | null | undefined,
  ) {}

  toJSON() {
    return {
      taskId: this.turn.id,
      version: this.turn.version,
      hubId: this.turn.runs_on,
      /** 고르기를 기다리는가 (고른 뒤 합치는 동안도 열려 있다) */
      open: this.turn.status === 'waiting',
      /** 골랐는가. 골랐는데 picked가 null이면 모두 쓰지 않은 것 */
      decided: this.picked !== undefined,
      picked: this.picked ?? null,
      rivals: this.lines,
    };
  }
}
