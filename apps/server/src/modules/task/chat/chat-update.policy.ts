import { BaseEntity, RuleViolation, ValueList } from '../../platform';
import { Task } from '../task/task';
import type { TaskRef } from '../task/task-refs.policy';
import type { ChatUpdateKind, ChatUpdateNew, TaskRow } from '../task.tables';
import { ChatReview } from './chat-review.policy';

/** 끝난 작업과 그 작업이 속한 대화 (ChatRepository.placeOf가 위로 올라가 찾는다) */
export type ChatPlaceRow = Pick<
  TaskRow,
  'id' | 'status' | 'result' | 'title' | 'agent_id' | 'payload' | 'space_id'
> & { chat_id: string; root_id: string };

/** 에이전트가 남기는 소식 (MCP post_update): 글과, 판단이면 그 모양 (DecisionNote, 다른 종류는 null) */
export interface ChatSaid {
  text: string;
  data: Record<string, unknown> | null;
}

/**
 * 일하는 중에 보낸 말의 data: hear는 누가 듣는가 (now 도는 AI · start 시작할 때), device는 기기가 보냈으면 그 기기.
 * hear가 없으면 따로 답하는 작업이 맡는다. refs: 함께 붙인 사진 (TaskRef 줄)
 */
export type SayData = {
  hear?: 'now' | 'start';
  device?: string | null;
  refs?: readonly TaskRef[];
} | null;

/** 끝난 작업이 남기는 소식 (Chat.settled). said: 관리자에게 돌아가는 말이면 task.chat.said에 실을 글 (2026-11-23) */
export interface SettledLine {
  kind: ChatUpdateKind;
  text: string;
  said?: { text: string };
}

// 대화의 소식 (task.chat_updates, 2차 1-1 · docs/API설계.md 4장 agent_updates). 무엇이 소식이 되는지 한 곳에서 정한다.
//   에이전트(하위 작업)이 끝남 · 실패 → member_done · member_failed, 회차가 끝남 · 실패 → final · failed,
//   덧붙인 말에 상대가 답함 → reply, 검토자 짝이 결과를 검토함 → review (2차 2단계),
//   대표의 목표 확인 질문(ask_brief) → question (O-2 전의 배정 질문 · routed는 옛 기록으로만 남는다),
//   에이전트가 post_update로 남김 → progress · decision · assumption, 일하는 중에 보낸 말 → appended, 그 말을 읽음 → heard.
// 글은 AI가 쓴 결과 · 관리자의 말을 자르기만 한다 (설명 문장을 코드에서 덧붙이지 않는다). 취소는 소식이 아니다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. Chat · ChatRepository · Query가 함께 쓴다
export class ChatUpdates {
  /** 소식이 쌓였다는 변경 신호 (agent_updates가 기다린다. 이벤트가 아니다) */
  static readonly TOPIC = 'task.chat.updated';
  static readonly TEXT_MAX = 2000;
  static readonly APPENDED = 'appended';
  /** 일하는 중에 보낸 말을 AI가 읽었거나 따로 답하게 됐다 (ChatSays, 2026-12-29) */
  static readonly HEARD = 'heard';
  static readonly REPLY = 'reply';
  static readonly REVIEW = 'review';
  /** 회차의 최종 답 (알림이 된다) */
  static readonly FINAL = 'final';
  /** 대표의 목표 확인 질문 (ask_brief, 2026-11-20). O-2 전의 배정 질문도 같은 종류로 기록에 남아 있다 */
  static readonly QUESTION = 'question';
  /** ask_agent가 기다리는 답 (덧붙인 말의 답 · 최종 답 · 실패 · 대표의 목표 확인 질문 ask_brief) */
  static readonly ANSWERS: readonly ChatUpdateKind[] = ['reply', 'final', 'failed', 'question'];
  /** 에이전트가 post_update로 남기는 종류 (작업마다 POST_MAX개) */
  static readonly POSTED: readonly ChatUpdateKind[] = ['progress', 'decision', 'assumption'];
  static readonly POST_MAX = 20;
  /** 덧붙인 말은 회차마다 이만큼 */
  static readonly APPEND_MAX = 10;

  /** 소식 한 줄 (Chat.note가 쌓고 ChatRepository.saveParts가 넣는다) */
  static line(
    chat: { spaceId: string; id: string },
    kind: ChatUpdateKind,
    text: string,
    taskId: string | null,
    agentId: string | null,
    now: Date,
    data: Record<string, unknown> | null = null,
  ): ChatUpdateNew {
    return {
      id: BaseEntity.newId(),
      space_id: chat.spaceId,
      chat_id: chat.id,
      kind,
      text: ChatUpdates.text(text),
      task_id: taskId,
      agent_id: agentId,
      created_at: now,
      data,
    };
  }

  /** post_update로 남길 수 있는가: 종류와 작업마다의 개수 (posted: 그 작업이 이미 남긴 수) */
  static assertPostable(kind: string, posted: number): asserts kind is ChatUpdateKind {
    if (!ValueList.has(ChatUpdates.POSTED, kind))
      throw new RuleViolation(`종류는 ${ChatUpdates.POSTED.join(' · ')} 중 하나예요`);
    if (posted >= ChatUpdates.POST_MAX)
      throw new RuleViolation(`소식은 작업마다 ${ChatUpdates.POST_MAX}개까지예요`);
  }

  /** 덧붙인 말 하나를 더해도 되는가 (Chat.append): 회차마다 APPEND_MAX개, TEXT_MAX자까지 */
  static assertAppend(appended: number, text: string): void {
    if (appended >= ChatUpdates.APPEND_MAX)
      throw new RuleViolation(
        `일하는 중에는 ${ChatUpdates.APPEND_MAX}번까지 이어서 말할 수 있어요`,
      );
    if (text.length > ChatUpdates.TEXT_MAX)
      throw new RuleViolation(`일하는 중에는 한 번에 ${ChatUpdates.TEXT_MAX}자까지예요`);
  }

  /** 소식의 글: 앞뒤 공백을 떼고 TEXT_MAX자로 자른다. 비었으면 RuleViolation */
  static text(raw: string): string {
    const body = raw.trim();
    if (!body) throw new RuleViolation('소식의 글이 비었어요');
    return ChatUpdates.cut(body, ChatUpdates.TEXT_MAX);
  }

  /** 끝난 작업이 남기는 소식의 종류와 글. 소식이 아니면 null (취소 · 아직 안 끝남) */
  static settled(place: ChatPlaceRow): SettledLine | null {
    const result = (place.result ?? {}) as { text?: unknown; error?: unknown };
    const said = typeof result.text === 'string' ? result.text.trim() : '';
    const error = typeof result.error === 'string' ? result.error : '';
    const root = place.id === place.root_id;
    const chat = (
      place.payload as { chat?: { reply?: unknown; review?: unknown; accept?: unknown } } | null
    )?.chat;
    if (place.status === Task.DONE) {
      if (!root) return { kind: 'member_done', text: `${place.title} — ${said || '-'}` };
      if (chat?.reply)
        return { kind: ChatUpdates.REPLY, text: said || '-', said: ChatUpdates.said(said) };
      // 검토의 답은 JSON 판정이라 소식에는 판정과 까닭 한 줄로 (검증 고리 V)
      if (chat?.review) {
        const line = ChatReview.line(ChatReview.parse(said));
        const head = chat.accept ? 'Moda 판단 · ' : '';
        return { kind: ChatUpdates.REVIEW, text: `${head}${line}` };
      }
      const path = `/admin/chats/${place.chat_id}`;
      return {
        kind: ChatUpdates.FINAL,
        text: `${ChatUpdates.cut(said || '-', 1700)}\n\n${path}`,
        said: ChatUpdates.said(said),
      };
    }
    if (place.status === Task.FAILED) {
      if (!root) return { kind: 'member_failed', text: `${place.title} — ${error || '-'}` };
      return {
        kind: 'failed',
        text: error || '-',
        said: ChatUpdates.said(error),
      };
    }
    return null;
  }

  /** task.chat.said의 글: 메신저 한 통(4096자)에 제목 · 링크와 함께 들어가게 앞 3500자 */
  private static said(text: string): { text: string } {
    return { text: ChatUpdates.cut(text || '-', 3500) };
  }

  private static cut(text: string, max: number): string {
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
  }
}
