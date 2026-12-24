import { type Why, whyOf } from '../run-did';
import type { PilotAct } from './pilot-answer';

// 화면을 보며 하는 일이 나아가고 있는가 (docs/허브.md 5m장). 나아가지 못하는 것만 막힌 것으로 센다:
// 로딩을 기다리는 것과, 화면이 바뀌는 동안 같은 명령을 되풀이하는 것(긴 목록 굴리기 · 다음 달 누르기)은 막힌 것이 아니다.
// 다만 끝없이 하지는 않게 한도를 둔다

/** 이만큼 잇달아 나아가지 못하면 막힌 것. 마지막 모델이 막히면 일이 끝나므로 조금 더 해 본다 */
const IDLE_MAX = 2;
const IDLE_LAST_MAX = 4;
/** 바뀌지 않는 화면을 이만큼 기다리면 막힌 것 (ms) */
const WAIT_MAX = 25_000;
/** 화면이 바뀌어도 같은 명령을 잇달아 이만큼 하면 막힌 것 · 이만큼부터 모델에게 알린다 */
const REPEAT_MAX = 12;
const REPEAT_TELL = 4;

/** 크게 바뀜 · 사진만 조금 다름(글자 하나 · 깜빡이는 커서) · 똑같음 */
export type Change = 'moved' | 'slight' | 'none';

interface Turn {
  readonly acts: readonly PilotAct[];
  /** 못 한 까닭의 말과 그 code */
  readonly failed: string | null;
  readonly code?: string | null;
  readonly change: Change;
  /** 크게 볼 사진을 새로 받았다 */
  readonly closer: boolean;
}

/** 모델 하나의 걸음. 모델이 바뀌면 새로 센다 */
export class FlightPace {
  /** 막힌 까닭. 나아가고 있으면 null */
  stuck: string | null = null;
  /** 막힌 까닭의 값 (결과에 싣는다, D1c-1). 여기서 막힌 것이 아니면 모델이 못 한다고 한 것 */
  why: Why = 'gave_up';
  /** 이번 차례에 나아가지 못했다 */
  slipped = false;
  private idle = 0;
  private waited = 0;
  private repeated = 1;
  private last = '';

  constructor(private readonly final: boolean) {}

  static change(moved: boolean, same: boolean): Change {
    if (moved) return 'moved';
    return same ? 'none' : 'slight';
  }

  /** 차례 하나를 세고, 화면이 어땠는지 모델에게 할 말을 돌려준다 */
  step({ acts, failed, code, change, closer }: Turn): string {
    const now = JSON.stringify(acts);
    this.repeated = now === this.last ? this.repeated + 1 : 1;
    this.last = now;
    const waits = acts.length > 0 && acts.every((a) => a.kind === 'wait');
    const wrote = change === 'slight' && acts.some((a) => a.kind === 'type');
    this.slipped = failed !== null || !(change === 'moved' || closer || waits || wrote);
    this.idle = this.slipped ? this.idle + 1 : 0;
    this.waited = waits && change !== 'moved' ? this.waited + FlightPace.ms(acts) : 0;
    if (this.idle >= (this.final ? IDLE_LAST_MAX : IDLE_MAX))
      this.stop(failed ?? '눌러도 화면이 나아가지 않아요', code ? whyOf(code) : 'no_change');
    else if (this.waited >= WAIT_MAX) this.stop('기다려도 화면이 바뀌지 않아요', 'loading');
    else if (!waits && this.repeated >= REPEAT_MAX)
      this.stop('같은 동작을 되풀이해도 끝나지 않아요', 'loop');
    return this.words(change, closer, waits);
  }

  private stop(stuck: string, why: Why): void {
    this.stuck = stuck;
    this.why = why;
  }

  private words(change: Change, closer: boolean, waits: boolean): string {
    if (!waits && this.repeated >= REPEAT_TELL)
      return ` 같은 명령이 ${this.repeated}번째입니다. 목표에 가까워지지 않았으면 다른 길을 찾으세요.`;
    if (change === 'moved' || closer) return '';
    return change === 'none'
      ? ' 화면은 그대로입니다.'
      : ' 화면이 크게 바뀌지 않았습니다. 글자나 표시처럼 작은 변화는 사진에서 확인하세요.';
  }

  /** 기다린 시간. 0으로 적어도 한 번은 센다 */
  private static ms(acts: readonly PilotAct[]): number {
    return acts.reduce((sum, a) => sum + (a.kind === 'wait' ? Math.max(a.ms, 500) : 0), 0);
  }
}
