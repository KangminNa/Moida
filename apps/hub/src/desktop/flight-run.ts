import type { VerbContext } from '../hands';
import type { DeskNotes, FlightNotes } from './desk-notes';
import { FlightReport } from './flight-report';
import type { FlightRoutine } from './flight-routine';
import { PilotReading } from './pilot-reading';
import { PilotSteps } from './pilot-steps';
import type { PilotTask } from './pilot-task';

// 일 하나가 처음부터 끝까지 쥐는 것 (docs/허브.md 8n장). Chrome 직접 연결로 하다가 화면을 보는 길로 바꿔도
// 걸린 시간 · 한 것 · 읽은 것 · 끝난 단계 · 사용법의 자취가 이어진다

/** 글로 보며 한 일의 끝. done이 아니면 까닭과 함께 화면을 보는 길이 잇는다 */
export interface PageEnd {
  readonly done: boolean;
  readonly stuck: string | null;
  readonly model: string;
}

export class FlightRun {
  readonly out: FlightReport;
  readonly notes: FlightNotes;
  readonly steps: PilotSteps;
  readonly reading = new PilotReading();
  /** 배운 순서와 정답지: 글로 하다가 화면으로 바꿔도 한 차례로 남는다 */
  readonly routine: FlightRoutine;
  /** 모델이 답한 차례 */
  turns = 0;
  /** Chrome 직접 연결로 한 것. 하지 않았으면 null */
  page: PageEnd | null = null;
  /** 글로 하던 탭 (8r-3장) */
  tab: string | null = null;

  constructor(
    readonly task: PilotTask,
    notes: DeskNotes,
    ctx: VerbContext,
    readonly now: () => number,
  ) {
    this.out = new FlightReport(now);
    this.notes = notes.open(ctx, task.feature);
    this.steps = new PilotSteps(task.steps);
    this.routine = notes.routine(task.feature, task.goal);
  }

  /** 할 일의 글 */
  get said(): string {
    return [this.task.goal, ...this.task.steps.map((s) => s.do)].join('\n');
  }

  get late(): boolean {
    return this.out.used() > this.task.seconds * 1000;
  }

  /** 화면을 보는 모델에게: 앞에서 멈춘 까닭. 이미 한 것을 되풀이하지 않게 */
  get before(): string | null {
    if (!this.page || this.page.done) return null;
    return `${this.page.stuck ?? '막혔어요'} ("지금까지"에 적힌 것은 이미 했습니다. 됐는지 화면에서 확인하고 남은 것만 합니다)`;
  }
}
