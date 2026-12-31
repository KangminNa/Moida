import { RuleViolation } from '../../platform';
import type { AgentRow } from '../task.tables';

/** 요청 하나가 지금까지 쓴 것 (TurnBudgetQuery가 기록에서 센다) */
export type TurnUsage = {
  /** 첫 회차부터 지금까지의 분 (사람 승인을 기다린 시간은 뺐다) */
  minutes: number;
  /** 회차들과 그 아래 하위 작업이 API 키로 쓴 토큰 합 (캐시에서 읽은 것은 뺀다). 구독으로 쓴 것은 세지 않는다 */
  tokens: number;
  /** 실행 수 (task_runs) */
  runs: number;
};

/** 요청 하나의 예산 (대표 에이전트의 turn_minutes · turn_tokens · turn_runs) */
export type TurnLimits = TurnUsage;

// 요청 하나의 예산 (2026-12-08, 사용자 "일 언제까지해..?": 12시간 넘게 돈 대화). 요청 = 관리자가 보낸 회차 하나와
// 검토 루프가 이어서 연 고치는 회차들, 그 아래 일 전부. 시간 · 토큰 · 실행 수 가운데 하나라도 넘으면 서버가 일을 멈추고
// 지금까지 가장 나은 회차로 카드를 만든다 (TurnBudgetJob → ChatResultService). 80%를 넘으면 대화에 한 줄 알린다.
// 위임(split)도 넘은 요청에서는 받지 않는다. 대표가 승인 없이 바꾸고 관리자에게 알린다 (검토 회차와 같은 품질 · 비용 칸, D1)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳
export class TurnBudget {
  static readonly DEFAULT: TurnLimits = { minutes: 120, tokens: 1_000_000, runs: 40 };
  static readonly RANGE: Readonly<Record<keyof TurnLimits, readonly [number, number]>> = {
    minutes: [10, 720],
    tokens: [100_000, 10_000_000],
    runs: [5, 200],
  };
  /** 이만큼 쓰면 대화에 한 줄 (한 번) */
  static readonly WARN_PERCENT = 80;
  private static readonly LABEL: Record<keyof TurnLimits, string> = {
    minutes: '시간',
    tokens: '토큰',
    runs: '실행',
  };
  private static readonly UNIT: Record<keyof TurnLimits, string> = {
    minutes: '분',
    tokens: '',
    runs: '번',
  };

  /** 대표 에이전트의 칸에서 */
  static of(agent: Pick<AgentRow, 'turn_minutes' | 'turn_tokens' | 'turn_runs'>): TurnLimits {
    return { minutes: agent.turn_minutes, tokens: agent.turn_tokens, runs: agent.turn_runs };
  }

  /** 칸 하나의 값 검사 (Agent의 RULES) */
  static check(key: keyof TurnLimits, value: number): number {
    const [min, max] = TurnBudget.RANGE[key];
    if (!Number.isInteger(value) || value < min || value > max)
      throw new RuleViolation(
        `요청 하나의 ${TurnBudget.LABEL[key]} 예산은 ${min.toLocaleString('ko-KR')}~${max.toLocaleString('ko-KR')}${TurnBudget.UNIT[key]}이에요`,
      );
    return value;
  }

  /** 가장 많이 쓴 칸의 몫 (0~, 100이면 다 씀) */
  static percent(usage: TurnUsage, limits: TurnLimits): number {
    const keys = Object.keys(limits) as (keyof TurnLimits)[];
    return Math.floor(Math.max(...keys.map((k) => (usage[k] / limits[k]) * 100)));
  }

  /** 넘은 칸의 한 줄 ("시간 121/120분"). 넘지 않았으면 null */
  static over(usage: TurnUsage, limits: TurnLimits): string | null {
    const keys = Object.keys(limits) as (keyof TurnLimits)[];
    const key = keys.find((k) => usage[k] >= limits[k]);
    if (!key) return null;
    const fmt = (n: number) => Math.floor(n).toLocaleString('ko-KR');
    return `${TurnBudget.LABEL[key]} ${fmt(usage[key])}/${fmt(limits[key])}${TurnBudget.UNIT[key]}`;
  }

  /** 1분마다 할 것: 넘었으면 멈추기(넘은 칸), WARN_PERCENT를 넘었으면 알리기(몫), 아니면 null */
  static next(usage: TurnUsage, limits: TurnLimits): { stop: string } | { warn: number } | null {
    const over = TurnBudget.over(usage, limits);
    if (over) return { stop: over };
    const percent = TurnBudget.percent(usage, limits);
    return percent >= TurnBudget.WARN_PERCENT ? { warn: percent } : null;
  }

  /** 넘어서 멈출 때 대화에 남기는 한 줄 */
  static stopLine(over: string): string {
    return `요청 예산을 넘어 멈췄어요 (${over}). 지금까지 가장 나은 회차로 결과를 정리해요`;
  }

  /** 멈춘 회차의 답 자리에 보이는 까닭 */
  static stopWhy(over: string): string {
    return `요청 하나의 한도를 넘어 멈췄어요 (${over}). 이어서 해 달라고 하면 새 한도로 다시 시작해요`;
  }

  /** 80%를 넘었을 때의 한 줄 */
  static warnLine(percent: number): string {
    return `요청 예산의 ${percent}%를 썼어요. 넘으면 멈추고 지금까지 가장 나은 회차로 정리해요`;
  }

  /** 맡을 러너 없이 오래 기다린 일의 까닭 (일의 종류마다 필요한 러너) */
  static stuckLine(kind: string): string {
    const why =
      kind === 'code'
        ? '코드 칸이 꺼져 있어요'
        : kind === 'browse'
          ? '서버 브라우저가 꺼져 있어요'
          : '일을 받는 러너가 없어요';
    return `맡을 러너가 없어요: ${why}`;
  }

  /** 넘은 요청에서 더 맡기지 않는다 (split) */
  static assertLeft(usage: TurnUsage, limits: TurnLimits): void {
    const over = TurnBudget.over(usage, limits);
    if (over)
      throw new RuleViolation(
        `요청 예산을 넘어 더 맡기지 않아요 (${over}). 지금 결과로 답을 정리해요`,
      ).because('turn_budget');
  }
}
