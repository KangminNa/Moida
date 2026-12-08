import { RuleViolation } from '../../platform';
import type { TaskRow } from '../task.tables';

/** 위임 사슬의 한 칸: 그 일을 맡은 에이전트와 받은 지시(공백을 줄이고 앞부분만) */
export interface ChainLink {
  agent: string;
  ask: string;
}

type ChainRow = Pick<TaskRow, 'agent_id' | 'instruction' | 'payload' | 'depth'>;

// 위임 사슬 (2026-11-28, 에이전트도 맡김): 하위 작업의 payload.chain에 위 작업들(맨 위부터 바로 위까지)의 담당 · 지시를 싣고
// 맡길 때마다 본다. 깊이 한도(DelegationPolicy.DEPTH_MAX)가 있어 길어야 두 칸이다. 막는 것 둘:
// - 고리: 위에서 이미 그 에이전트가 같은 지시로 받은 일을 다시 그 에이전트에게 (A → B → A로 같은 일이 돌아감)
// - 통째로 넘기기: 위임받은 에이전트가 받은 지시를 그대로 다른 에이전트에게 (나눌 부분만 맡긴다). 맨 위 일(대표 · 관리자가 맡긴 일)은 그대로 넘겨도 된다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. DelegationPolicy.subtask가 부른다
export class DelegationChain {
  /** 견주는 지시의 길이 (앞부분이 같으면 같은 일로 본다) */
  static readonly ASK_MAX = 400;

  /** 지시를 견줄 모양으로: 공백을 하나로, 앞뒤 공백 없이, 앞부분만 */
  static askOf(instruction: string | null | undefined): string {
    return (instruction ?? '').replace(/\s+/g, ' ').trim().slice(0, DelegationChain.ASK_MAX);
  }

  /** 위 작업까지의 사슬 (위 작업 자신 포함): 하위 작업의 payload.chain이 된다 */
  static next(parent: ChainRow): ChainLink[] {
    const above = DelegationChain.of(parent);
    const self = parent.agent_id
      ? [{ agent: parent.agent_id, ask: DelegationChain.askOf(parent.instruction) }]
      : [];
    return [...above, ...self];
  }

  /** 이 하위 작업이 고리이거나 받은 일을 통째로 넘기는 것이면 RuleViolation */
  static assertNew(parent: ChainRow, workerId: string, instruction: string | null | undefined) {
    const ask = DelegationChain.askOf(instruction);
    if (!ask) return;
    if (DelegationChain.next(parent).some((l) => l.agent === workerId && l.ask === ask))
      throw new RuleViolation(
        '그 에이전트가 위에서 같은 지시로 받은 일이에요. 같은 일을 되돌려 맡기지 않아요',
      );
    if (parent.depth > 0 && ask === DelegationChain.askOf(parent.instruction))
      throw new RuleViolation('받은 지시를 그대로 넘기지 않아요. 나눌 부분만 맡겨요');
  }

  private static of(row: ChainRow): ChainLink[] {
    const chain = (row.payload as { chain?: unknown } | null)?.chain;
    if (!Array.isArray(chain)) return [];
    return chain.filter(
      (l): l is ChainLink =>
        typeof l === 'object' &&
        l !== null &&
        typeof (l as ChainLink).agent === 'string' &&
        typeof (l as ChainLink).ask === 'string',
    );
  }
}
