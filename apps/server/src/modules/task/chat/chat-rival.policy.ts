import { type Actor, Forbidden, HubDevices, RuleViolation } from '../../platform';
import { AgentRuntime } from '../agent/agent-runtime.policy';
import { Engines } from '../ai/engines';
import { PartCopy } from '../task/part-copy.policy';
import type { TaskRow } from '../task.tables';

type Payload = Readonly<Record<string, unknown>>;
/** 후보 하나의 엔진 · 모델 (빈 글이면 그 엔진의 기본) */
export interface RivalOption {
  readonly tool: string;
  readonly model: string;
}
/** 회차의 payload.rivals. picked는 고른 뒤에만: 후보의 작업 id, 모두 쓰지 않으면 null */
interface RivalMark {
  readonly options: readonly RivalOption[];
  readonly picked?: string | null;
}
/** 후보의 일 하나와 쓴 것 (ChatRivalRepository.rivalRows) */
export type RivalRow = Pick<
  TaskRow,
  'id' | 'space_id' | 'runs_on' | 'status' | 'payload' | 'result' | 'title' | 'finished_at'
> & { started_at: Date | null; tokens: number };

// 같은 일을 둘에게 맡기고 하나 고르기 (O4b 2026-12-23, docs/허브.md 5t). 회차는 일하지 않고 고르기를 기다리고(waiting pick),
// 그 아래에 후보마다 일 하나가 자기 사본에서 같은 지시로 돈다. 고르는 것은 사람만이고 고른 것만 세션에 합친다. 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 규칙 한 곳. ChatRivals · 서비스 · 읽기가 쓴다
export class ChatRival {
  static readonly WAIT = 'pick';
  static readonly MIN = 2;
  static readonly MAX = 3;
  private static readonly OPEN = ['queued', 'running', 'waiting'];
  /** 후보가 답의 마지막 줄에 적는 테스트 결과 (틀 rival) */
  private static readonly TESTS = /^[\s>*_-]*테스트\s*:\s*(.+?)[\s*_]*$/;

  /** 관리자의 Moida 앱인가: 화면에서 사람이 누른 것만 이 길로 온다. AI의 일 · 연결한 도구 · 팀원의 앱은 아니다 */
  static assertApp(actor: Actor): void {
    if (!HubDevices.isApp(actor) || actor.ownerId !== null)
      throw new Forbidden('owner', '관리자의 Moida 앱에서만 할 수 있어요');
  }

  /** 엔진 · 모델 이름을 보고, 같은 짝이 둘이면 422 rivals_same */
  static options(raw: readonly { engine: string; model: string }[]): RivalOption[] {
    const options = raw.map((r) => {
      const tool = AgentRuntime.tool(r.engine);
      // 등급(빠름 · 보통 · 최고)은 그 엔진의 모델로 풀어 둔다
      return { tool, model: AgentRuntime.model(Engines.of(tool).modelFor(r.model.trim())) };
    });
    const keys = options.map((o) => `${o.tool}:${o.model}`);
    if (new Set(keys).size < keys.length)
      throw new RuleViolation('엔진과 모델이 같은 후보가 있어요').because('rivals_same');
    return options;
  }

  static of(payload: unknown): RivalMark | null {
    return (payload as { rivals?: RivalMark } | null)?.rivals ?? null;
  }

  static asked(payload: Payload, options: readonly RivalOption[]): Record<string, unknown> {
    return { ...payload, rivals: { options } };
  }

  static picked(payload: Payload, picked: string | null): Record<string, unknown> {
    return { ...payload, rivals: { ...ChatRival.of(payload), picked } };
  }

  static open(row: Pick<RivalRow, 'status'>): boolean {
    return ChatRival.OPEN.includes(row.status);
  }

  /** 고를 수 있는가: 끝까지 한 후보만 */
  static ready(row: Pick<RivalRow, 'status'>): boolean {
    return row.status === 'done';
  }

  /** 화면에 보일 이름: 엔진, 모델을 골랐으면 모델까지 */
  static nameOf({ tool, model }: RivalOption): string {
    return `${Engines.of(tool).label} ${model}`.trim();
  }

  /** 후보의 일이 싣는 것. 앞 대화 · 참조는 회차의 것 그대로 (같은 지시, 같은 자료) */
  static payloadOf(turn: unknown, option: RivalOption, count: number): Record<string, unknown> {
    const { chat, refs } = (turn ?? {}) as { chat?: { history?: unknown }; refs?: unknown };
    return {
      rival: { count, history: chat?.history ?? [] },
      runtime: { tool: option.tool, model: option.model },
      ...(refs === undefined ? {} : { refs }),
    };
  }

  /** 고른 후보를 합치는 중이면 null, 끝났으면 회차의 답 */
  static answer(chosen: RivalRow, rows: readonly RivalRow[]): string | null {
    const part = PartCopy.of(chosen.payload);
    if (!part?.merge || PartCopy.asking(part.merge)) return null;
    const lines: string[] = [];
    if (PartCopy.stuck(chosen.payload)) {
      const files = part.files.length > 0 ? ` (${part.files.join(', ')})` : '';
      lines.push(`합치지 못한 브랜치: ${ChatRival.branchOf(chosen)}${files}`);
    }
    const others = rows.filter((r) => r.id !== chosen.id && ChatRival.branchOf(r));
    if (others.length > 0)
      lines.push(
        `고르지 않은 후보의 브랜치: ${others.map((r) => ChatRival.branchOf(r)).join(' · ')}`,
      );
    return [ChatRival.textOf(chosen.result), ...lines].filter(Boolean).join('\n\n');
  }

  static textOf(result: unknown): string {
    const text = (result as { text?: unknown } | null)?.text;
    return typeof text === 'string' ? text.trim() : '';
  }

  static errorOf(result: unknown): string | null {
    const error = (result as { error?: unknown } | null)?.error;
    return typeof error === 'string' ? error : null;
  }

  /** 후보가 스스로 알린 테스트 결과. 적지 않았으면 null */
  static testsOf(text: string): string | null {
    for (const line of text.split('\n').reverse()) {
      const found = ChatRival.TESTS.exec(line)?.[1];
      if (found) return found.slice(0, 200);
    }
    return null;
  }

  static branchOf(row: Pick<RivalRow, 'payload'>): string | null {
    return (row.payload as { copy?: { branch?: string } } | null)?.copy?.branch ?? null;
  }
}
