import { Task } from '../task/task';
import type { TaskRefs } from '../task/task-refs.policy';
import type { TaskRow } from '../task.tables';

/** 앞 회차 작업에서 이전 대화를 만드는 데 읽는 칸 */
export type ChatTurnRow = Pick<
  TaskRow,
  'id' | 'instruction' | 'result' | 'status' | 'wait_reason' | 'payload'
> & {
  /** 그 회차가 도는 동안 한 말과, 따로 답했으면 그 답 (오래된 것부터) */
  said?: readonly { text: string; answer: string | null }[] | null;
};

/**
 * 회차 하나에 더 실을 것 (Chat.send): deviceId 기기가 보냈으면, fix 서버가 다시 맡기는 회차, fixBy 다시 맡긴 까닭,
 * note · deliver 서버가 연 회차의 화면용 한 줄과 물려받은 받을 것 (O-3), refs 이 회차의 참조 (TaskRefs)
 */
export type ChatTurnExtra = {
  deviceId?: string | null;
  fix?: boolean;
  fixBy?: string;
  note?: string;
  deliver?: string | null;
  refs?: TaskRefs;
  /** 고치는 회차가 물려받는 앞 회차의 설계 (payload.plan, 2026-12-08 설계 먼저) */
  plan?: unknown;
  /** 관리자가 도는 회차를 멈추고 지시를 바꾼 회차 (H4h 2026-12-19): 바꾼 회차와 그 지시의 앞부분 */
  redirect?: { turn: number; before: string };
  /** PR의 CI 실패(O6a) · 리뷰 의견(O6b) · 지켜보던 대화의 새 말(V5b) · 켜 둔 사이트의 새것(8p장)으로 서버가 연 회차. 관리자의 말도, 검토 루프가 고치는 회차도 아니다 */
  pull?: 'ci' | 'review' | 'reply' | 'arrive' | 'todo';
};

// 회차 작업에 싣는 이전 대화 (payload.chat.history). 러너가 "이전 대화 (자료)"로 그린다.
// 관리자의 메시지(작업의 지시)와 에이전트의 답(작업의 결과)을 번갈아 마지막 4회차만 다 싣고 그 앞 40회차는 제목 줄만 싣는다 (S1c):
// 메시지마다 AI를 새로 띄우므로 길어질수록 느리고 토큰이 든다.
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. Chat과 ChatRepository가 함께 쓴다
export class ChatHistory {
  /** 글의 첫 줄을 max자까지 (대화 제목 · 회차 작업의 제목). 비었으면 "대화" */
  static firstLine(text: string, max: number): string {
    const line = text.trim().split('\n')[0]?.trim() ?? '';
    return (line || '대화').slice(0, max);
  }

  /** 지시를 바꾼 회차가 싣는 앞 지시의 길이 (H4h) */
  static readonly REDIRECT_BEFORE = 200;

  /** 끝에서부터 잇달아 지시를 바꾼 회차 수 (payload.chat.redirect가 있는 회차, H4h) */
  static redirectRun(turns: readonly ChatTurnRow[]): number {
    let run = 0;
    for (let i = turns.length - 1; i >= 0; i--) {
      const chat = (turns[i]?.payload as { chat?: { redirect?: unknown } } | null)?.chat;
      if (!chat?.redirect) break;
      run++;
    }
    return run;
  }

  /** 말 · 답을 다 싣는 마지막 회차 수 (S1c 2026-12-16, docs/세션.md 7장) */
  static readonly FULL = 4;
  /** 그 앞에서 제목 한 줄만 싣는 회차 수. 더 앞은 Moda가 chat_read로 당긴다 */
  static readonly TITLES = 40;
  /** 읽어 오는 앞 회차 수 (ChatRepository.previousTurns) */
  static readonly TURNS = ChatHistory.FULL + ChatHistory.TITLES;
  /** 메시지 · 답 하나의 길이 */
  static readonly TEXT_MAX = 4000;
  /** 제목 줄의 길이 */
  static readonly TITLE_MAX = 120;

  /**
   * 앞 회차들(오래된 것부터) → [{ from, text }]. 마지막 FULL회차는 owner · agent로 다 싣고,
   * 그 앞은 from: title로 "N회차 · 메시지 첫 줄 · 상태" 한 줄, 더 앞이 있으면 from: more로 당겨 읽으라는 한 줄
   */
  static of(previous: readonly ChatTurnRow[]): Record<string, string>[] {
    const kept = previous.slice(-ChatHistory.TURNS);
    const full = kept.slice(-ChatHistory.FULL);
    const titles = kept.slice(0, kept.length - full.length);
    const first = ChatHistory.turnOf(kept[0] ?? { payload: null });
    return [
      ...(first > 1 ? [{ from: 'more', text: `1~${first - 1}회차` }] : []),
      ...titles.map((turn) => ({
        from: 'title',
        text: `${ChatHistory.turnOf(turn)}회차 · ${ChatHistory.firstLine(turn.instruction, ChatHistory.TITLE_MAX)} · ${turn.status}`,
      })),
      ...full.flatMap((turn) => ChatHistory.talkOf(turn)),
    ];
  }

  /** 회차 하나의 주고받음: 메시지, 일하는 중에 한 말, 답. 따로 답한 말은 그 답과 함께 뒤에 */
  private static talkOf(turn: ChatTurnRow): Record<string, string>[] {
    const owner = (text: string) => ({ from: 'owner', text: ChatHistory.cut(text) });
    const agent = (text: string) => ({ from: 'agent', text: ChatHistory.cut(text) });
    const said = turn.said ?? [];
    return [
      owner(turn.instruction),
      ...said.filter((s) => !s.answer).map((s) => owner(s.text)),
      agent(ChatHistory.answerOf(turn)),
      ...said.flatMap((s) => (s.answer ? [owner(s.text), agent(s.answer)] : [])),
    ];
  }

  /** 같은 요청(requestId)으로 이미 보낸 회차인가: 응답을 놓쳐 다시 보낸 것 */
  static sentAs(turn: ChatTurnRow | undefined, requestId: string): boolean {
    const chat = (turn?.payload as { chat?: { requestId?: unknown } } | null)?.chat;
    return chat?.requestId === requestId;
  }

  /** 대화의 일이 몇 회차의 것인가 (payload.chat.turn: 회차 · 덧붙인 말의 답 · 검토). 없으면 0 */
  static turnOf(task: Pick<TaskRow, 'payload'>): number {
    const turn = (task.payload as { chat?: { turn?: unknown } } | null)?.chat?.turn;
    return typeof turn === 'number' ? turn : 0;
  }

  /** 앞 회차가 아직 끝나지 않았는가 (답을 기다리는 중) */
  static waiting(turn: ChatTurnRow | undefined): boolean {
    return turn !== undefined && [Task.QUEUED, Task.RUNNING, Task.WAITING].includes(turn.status);
  }

  static answerOf(turn: ChatTurnRow): string {
    const result = (turn.result ?? {}) as { text?: unknown; error?: unknown };
    if (typeof result.text === 'string' && result.text.trim()) return result.text;
    const stopped = turn.status === Task.CANCELLED;
    if (typeof result.error === 'string') return `(${stopped ? '멈춤' : '실패'}: ${result.error})`;
    return stopped ? '(취소됨)' : '(답 없음)';
  }

  static cut(text: string): string {
    return text.length > ChatHistory.TEXT_MAX
      ? `${text.slice(0, ChatHistory.TEXT_MAX)} …(줄임)`
      : text;
  }
}
