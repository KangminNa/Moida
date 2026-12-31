import type { TaskRefs } from '../task/task-refs.policy';
import type { ChatRow } from '../task.tables';
import type { ChatTurnExtra } from './chat-history.policy';
import { ChatPlace } from './chat-place.policy';

/** 따로 답할 말 하나 (Chat.reply): turn회차의 nth번째 말. late면 그 회차의 일이 읽지 못하고 끝났다 */
export interface ReplySaid {
  turn: number;
  nth: number;
  text: string;
  requestId: string;
  deviceId: string | null;
  late: boolean;
  /** 함께 붙인 사진 */
  refs: TaskRefs;
}

// 대화의 일을 찾는 request_id (작업 쪽에 대화를 가리키는 칸을 두지 않아서 이름으로 찾는다. 목표 실행과 같다):
//   회차 chat:<대화>:<회차>, 그 덧붙인 말의 답 …:reply:<n>, 검토 …:review, 대표 확인 …:accept.
//   2026-12-02 전의 결재마다 검수는 chat:<대화>:inspect:<결재>였다 (검토 루프 하나로 합치며 없앴다).
// O-2 전의 배정 일은 chat-route:<대화>:<id>였다 (대화의 토큰 합계에만 남는다). chat: 로 시작하지 않아 대화의 일 규칙에 섞이지 않는다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 이름 규칙 한 곳. Chat · Repository · Query가 함께 쓴다
export class ChatRequest {
  /** 회차 작업의 맨 앞 (SQL이 대화 id · 회차를 이어 붙인다) */
  static readonly TURN_PREFIX = 'chat:';
  /**
   * 대화의 일(회차 · 덧붙인 말의 답 · 검토)의 대기열 우선순위 (팀원 기다리기, 2026-11-19): 관리자가 기다리는 일이라
   * 스케줄 · 목표의 배경 일(0)보다 먼저 빌려 준다. 하위 작업은 위 작업의 우선순위를 물려받는다
   */
  static readonly PRIORITY = 10;
  /** O-2 전 배정 일의 맨 앞 (대화의 토큰 합계에만, SQL이 대화 id를 이어 붙인다) */
  static readonly ROUTE_PREFIX = 'chat-route:';

  /** 회차 작업 */
  static turn(chatId: string, turn: number): string {
    return `${ChatRequest.TURN_PREFIX}${chatId}:${turn}`;
  }

  /** 회차 작업의 request_id면 그 대화와 회차. 답 · 검토 · 하위 작업이면 null */
  static parse(requestId: string | null): { chatId: string; turn: number } | null {
    const [, chatId, turn] = /^chat:([0-9a-f-]{36}):(\d+)$/.exec(requestId ?? '') ?? [];
    return chatId ? { chatId, turn: Number(turn) } : null;
  }

  /** 회차의 결과를 결재 전에 검토하는 작업 (검토 루프 2단계). 회차마다 하나 */
  static review(chatId: string, turn: number): string {
    return `${ChatRequest.turn(chatId, turn)}:review`;
  }

  /** 회차의 결과를 Moda가 완료 조건마다 확인하는 작업 (검토 루프 3단계, ReviewLoop). 회차마다 하나 */
  static accept(chatId: string, turn: number): string {
    return `${ChatRequest.turn(chatId, turn)}:accept`;
  }

  /** from회차부터 to회차까지 (작업을 찾는 데 쓴다) */
  static turns(chatId: string, from: number, to: number): string[] {
    const ids: string[] = [];
    for (let turn = Math.max(1, from); turn <= to; turn++) ids.push(ChatRequest.turn(chatId, turn));
    return ids;
  }

  /** 회차 작업이 싣는 payload.chat (Chat.send) */
  static sent(
    row: ChatRow,
    turn: number,
    requestId: string,
    history: unknown,
    extra: ChatTurnExtra,
  ) {
    const { deviceId = null, fix = false, fixBy, note, deliver, redirect, pull } = extra;
    return {
      chatId: row.id,
      turn,
      requestId,
      history,
      ...(deviceId === null ? {} : { via: 'device', device: deviceId }),
      ...(pull ? { via: 'service', pull } : {}),
      ...(fix ? { fix: true, ...(fixBy ? { fixBy } : {}) } : {}),
      ...(note ? { note } : {}),
      ...(deliver ? { deliver } : {}),
      ...(row.target_hub_id ? { targetHubId: row.target_hub_id } : {}),
      ...ChatPlace.of(row),
      ...(redirect ? { redirect } : {}),
    };
  }

  /** 따로 답하는 작업이 싣는 payload.chat. 기기가 보낸 말이면 관리자의 말로 보지 않게 via: device */
  static reply(chatId: string, said: ReplySaid, history: unknown) {
    const { turn, requestId, deviceId, late } = said;
    const via = deviceId === null ? {} : { via: 'device', device: deviceId };
    return { chatId, turn, reply: true, ...(late ? { late } : {}), requestId, history, ...via };
  }

  /** 이 대화의 O-2 전 배정 일들의 앞부분 (토큰 합계) */
  static route(chatId: string): string {
    return `${ChatRequest.ROUTE_PREFIX}${chatId}:`;
  }
}
