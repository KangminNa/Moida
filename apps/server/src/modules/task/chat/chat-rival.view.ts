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
    readonly lines: readonly RivalLine[],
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

/** 다른 묶음의 응답 모양 (view끼리는 서로 가져오지 않는다) */
type EngineJson = { toJSON(): { name: string; label: string; models: unknown } };
type WindowJson = {
  toJSON(): { window: string; percent: number | null; resetsAt: string | null };
};
interface AppCheck {
  readonly state: string;
  readonly ms: number | null;
  readonly error: string | null;
  readonly testFiles: number | null;
  readonly baseline: string | null;
  readonly stale: boolean | null;
}
interface AppEngine {
  readonly engine: EngineJson;
  readonly left: readonly WindowJson[];
}
interface AppTurn {
  readonly turn: number;
  readonly view: ChatRivalsView;
  /** 후보마다 앱이 돌린 테스트 (lines와 같은 차례) */
  readonly checks: readonly (AppCheck | null)[];
}

/** MCP chat_rivals · pick_rival의 답: Moida 앱의 화면이 읽는다 (snake_case) */
export class AppRivalsView {
  constructor(
    private readonly engines: readonly AppEngine[],
    private readonly turn: AppTurn | null,
  ) {}

  toJSON() {
    return {
      /** 이 컴퓨터에서 맡길 수 있는 엔진. 대화를 물었으면 비어 있다 */
      engines: this.engines.map(({ engine, left }) => {
        const { name, label, models } = engine.toJSON();
        return {
          engine: name,
          label,
          models,
          left: left.map((w) => {
            const { window, percent, resetsAt } = w.toJSON();
            return { window, percent, resets_at: resetsAt };
          }),
        };
      }),
      /** 마지막 회차의 후보들. 후보를 맡긴 회차가 아니면 null */
      rivals: this.turn && AppRivalsView.turnOf(this.turn),
    };
  }

  private static turnOf({ turn, view, checks }: AppTurn) {
    const { version, open, decided, picked, rivals } = view.toJSON();
    return {
      turn,
      version,
      open,
      decided,
      picked,
      items: rivals.map(({ taskId, ...r }, i) => {
        const { testFiles, ...check } = checks[i] ?? {};
        return {
          task_id: taskId,
          ...r,
          check: checks[i] ? { ...check, test_files: testFiles } : null,
        };
      }),
    };
  }
}
