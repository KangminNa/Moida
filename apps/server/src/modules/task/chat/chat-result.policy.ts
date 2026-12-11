import { RuleViolation, SettingKinds, ValueList } from '../../platform';
import { CHAT_DELIVER, type ChatDeliver, type TaskRow } from '../task.tables';
import type { ChatTurnRow } from './chat-history.policy';

/** 지금 회차의 맨 위 작업과 그 회차의 검토 작업 (ChatRepository.turnState. 없으면 칸이 비어 있다) */
export type ChatTurnStateRow = {
  status: TaskRow['status'] | null;
  payload: TaskRow['payload'] | null;
  instruction: TaskRow['instruction'] | null;
  result: TaskRow['result'] | null;
  review_status: TaskRow['status'] | null;
  review_result: TaskRow['result'] | null;
  /** 대표 확인 작업 (2026-11-29 전달 전 검토 3단계) */
  accept_status: TaskRow['status'] | null;
  accept_result: TaskRow['result'] | null;
};

/** 가라앉은 회차의 모습 (ChatResultService가 모아 ChatResult.next에 넘긴다) */
export type ChatTurnSettled = {
  /** 아직 카드에 싣지 않은 결재 · 결과물 수 */
  items: number;
  /** 이 회차가 이미 기다리는 카드에 실렸는가 (실린 뒤에 다시 판단해도 받을 것이 빠졌다고 보지 않는다) */
  carded: boolean;
  /** 루프를 도는 회차면 검토 루프의 다음 할 일 (ReviewLoop.judge). 아니면 null */
  gate: string | null;
};

// 결과 결재의 판단 (2차 2단계 · 기획서 결정 2026-11-14). 상태 없음:
//   회차가 가라앉았을 때(도는 일이 없고 남은 일은 카드에 실릴 결재만 기다림) 다음에 할 일 하나,
//   받을 것(회차에 대표가 정한 값, 없으면 chats.deliver: TurnDeliver)의 검사, 카드에서 고른 항목.
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. 결과 카드의 서비스 · 읽기가 함께 쓴다
export class ChatResult {
  /** 다음에 할 일 */
  static readonly NONE = 'none';
  /** 검토 루프 (ReviewLoop): 검토 · 검토에 떨어져 고침 · 기계 검사에 떨어져 고침 · Moda 판단 · 그것에 떨어져 고침 */
  static readonly REVIEW = 'review';
  static readonly REVIEW_FIX = 'review_fix';
  static readonly QA_FIX = 'qa_fix';
  static readonly ACCEPT = 'accept';
  static readonly ACCEPT_FIX = 'accept_fix';
  static readonly CARD = 'card';
  /** 다시 맡긴 회차의 까닭 (payload.chat.fixBy): 검토 점수에 떨어져 고친 회차 (판정 기록의 round 2) */
  static readonly BY_REVIEW = 'review';
  /**
   * 받을 것마다 결과에 있어야 하는 것: 이름 끝이 그것인 결과물(빈 글이면 어떤 결과물이든), 또는 그 동작 중 하나의 결재
   * answer(짧은 답)는 없다: 검사하지 않는다 (O-3). 앱 코드 · 글(app_code · blog)은 2026-12-05 S9에 앱과 함께 없앴다 (DB 값은 기록으로 남는다)
   */
  private static readonly NEEDS: Readonly<
    Record<string, { output?: string; actions?: readonly string[] }>
  > = {
    file: { output: '' },
    html: { output: '.html' },
    browser: { actions: ['browser.site.publish'] },
    code: { actions: ['code.pr.merge'] },
    setting: { actions: ['task.setting.change'] },
  };

  /** 새로 정할 수 있는 받을 것 (DB 값 목록에서 없앤 앱 코드 · 글을 뺀다) */
  static readonly DELIVERS: readonly ChatDeliver[] = CHAT_DELIVER.filter(
    (d) => d !== 'app_code' && d !== 'blog',
  );

  /** 받을 것의 모양 검사. 비우면 null (대화 답) */
  static deliverOf(raw: string | null): ChatDeliver | null {
    if (raw === null) return null;
    if (!ValueList.has(CHAT_DELIVER, raw) || !ChatResult.DELIVERS.includes(raw))
      throw new RuleViolation(`받을 것은 ${ChatResult.DELIVERS.join(' · ')} 중 하나예요`);
    return raw;
  }

  /** 받을 것이 결과에 없으면 그 받을 것, 있거나 정하지 않았으면 null */
  static missing(
    deliver: string | null,
    actions: readonly string[],
    outputs: readonly string[],
  ): string | null {
    const need = deliver === null ? undefined : ChatResult.NEEDS[deliver];
    if (!need) return null;
    const ending = need.output;
    const has =
      ending !== undefined
        ? outputs.some((name) => name.toLowerCase().endsWith(ending))
        : (need.actions ?? []).some((action) => actions.includes(action));
    return has ? null : deliver;
  }

  /**
   * 카드에 대표가 이어서 하자고 한 설정 바꾸기(O-2 continue)가 있는가: 받을 것은 승인 뒤 이어서 낸다 (스토어 2-6, 앱 만들기 →
   * 첫 화면). 그때 카드는 "검사에 떨어짐"이 아니라 "승인하면 이어서"로 보인다
   */
  static continuesAfter(actions: readonly { action: string; payload: unknown }[]): boolean {
    return actions.some(
      (a) =>
        a.action === SettingKinds.ACTION &&
        (a.payload as { continue?: unknown } | null)?.continue === true,
    );
  }

  /** 있어야 하는 것의 이름 (검사 실패 지시문에 싣는다) */
  static needOf(deliver: string): string {
    const need = ChatResult.NEEDS[deliver];
    if (need?.output !== undefined) return need.output ? `${need.output} 결과물` : '결과물 하나';
    return `${need?.actions?.join(' · ') ?? deliver} 승인 요청`;
  }

  /**
   * 가라앉은 회차의 다음 할 일: 루프를 돌지 않는 회차(짧은 답)는 없음, 이미 카드에 실린 회차는 카드(남은 것을 더한다),
   * 그 밖은 검토 루프가 정한 것 (ReviewLoop.judge, Moda 2 S4a)
   */
  static next({ items, carded, gate }: ChatTurnSettled): string {
    if (gate === null) return items === 0 ? ChatResult.NONE : ChatResult.CARD;
    return carded ? ChatResult.CARD : gate;
  }

  /** 바로 앞까지 이어진 다시 맡긴 회차 수 (payload.chat.fix). by를 주면 그 까닭(fixBy)의 회차만 센다 */
  static fixesIn(
    previous: readonly Pick<ChatTurnRow, 'payload'>[],
    by: string | null = null,
  ): number {
    let count = 0;
    for (const turn of [...previous].reverse()) {
      const chat = (turn.payload as { chat?: { fix?: unknown; fixBy?: unknown } } | null)?.chat;
      if (chat?.fix !== true) break;
      if (by === null || chat.fixBy === by) count += 1;
    }
    return count;
  }

  /**
   * 카드에 실을 결과물 가운데 고친 것으로 바뀐 앞의 것 (검증 고리 V): 같은 이름이면 마지막 것만 싣는다.
   * 다시 맡긴 회차가 같은 파일을 고쳐 내면 앞의 것은 휴지통으로 (카드에서 고르지 않은 결과물과 같다).
   * upTo(가장 나은 회차 다음 회차 작업의 id, 2026-12-08): 그 뒤의 같은 이름은 싣지 않고 가장 나은 회차까지의 것을 싣는다.
   * id는 UUIDv7이라 만든 순서다
   */
  static superseded<T extends { readonly id: string; readonly name: string }>(
    made: readonly T[],
    upTo: string | null = null,
  ): readonly T[] {
    const last = new Map<string, string>();
    for (const output of made) {
      const key = output.name.toLowerCase();
      if (upTo !== null && output.id >= upTo && last.has(key)) continue;
      last.set(key, output.id);
    }
    return made.filter((output) => last.get(output.name.toLowerCase()) !== output.id);
  }

  /**
   * 승인할 때 카드에서 고른 항목. 보내지 않으면(null) 모두, 카드에 없는 id면 RuleViolation.
   * 빈 목록은 "모두 버리기"가 되어 실수 한 번에 결과물이 사라지므로 막는다 (모두 버리기는 반려로, 2026-12-11)
   */
  static picked(picked: readonly string[] | null, ids: readonly string[]): ReadonlySet<string> {
    if (picked === null) return new Set(ids);
    if (picked.length === 0 && ids.length > 0)
      throw new RuleViolation('고른 항목이 없어요. 모두 버리려면 반려해요');
    const unknown = picked.filter((id) => !ids.includes(id));
    if (unknown.length > 0) throw new RuleViolation('카드에 없는 항목이에요');
    return new Set(picked);
  }

  /** 결과 글 (작업의 result.text) */
  static textOf(result: unknown): string {
    const text = (result as { text?: unknown } | null)?.text;
    return typeof text === 'string' ? text : '';
  }
}
