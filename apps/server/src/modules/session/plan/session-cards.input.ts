import { PlanCards } from '@moida/transcript';
import { BaseRequest } from '../../platform';
import { ClientSession } from './client-session';
import { SessionPlanInput } from './session-plan.input';

/**
 * session_cards { request, before?, terms?, sessions?, client_session?, budget?, person? } (C5a, docs/세션.md 10장).
 * sessions가 없으면 세션 카드 목록, 있으면(5개까지) 그 세션들의 회차 카드.
 * before(Q1): 이 말 바로 앞의 말과 답. 그 안의 드문 낱말도 ★로 찾는다 ("그건 왜 없앴더라?"에는 찾을 낱말이 없다)
 * budget(F2): 목록 글의 글자 예산. 줄이면 싣는 세션 수도 줄인다 (사람의 도구에 그대로 들어가는 글이라 기본의 3만 자는 너무 크다)
 * person(A1): 이 사람의 세션만 (이름이나 "me")
 * client_session(F1): 사람의 도구가 지금 하는 세션. 목록에서 빼고, 짧은 승인이면 고르지 않는다
 */
export class SessionCardsInput extends BaseRequest {
  static readonly BUDGET_MIN = 2_000;
  static readonly BUDGET_MAX = PlanCards.SESSIONS_ROOM;
  static readonly PERSON_MAX = 80;
  static readonly BEFORE_MAX = 1000;

  private constructor(
    readonly request: string,
    readonly terms: readonly string[],
    readonly sessions: readonly string[],
    readonly client: ClientSession | null,
    readonly budget: number | null,
    readonly person: string | null,
    readonly before: string | null,
  ) {
    super();
  }

  static fromTool(raw: unknown): SessionCardsInput {
    return BaseRequest.read(raw, (f) => {
      const request = f.text('request', 4000).trim();
      if (!request) f.reject('request', '필수 문자열이에요');
      const terms = f.optionalTextList('terms', SessionPlanInput.TERMS_MAX, 80) ?? [];
      const sessions = (f.optionalTextList('sessions', PlanCards.PICK_SESSIONS, 36) ?? []).map(
        (id) => {
          if (!SessionPlanInput.SESSION.test(id)) f.reject('sessions', '세션 id(UUID)예요');
          return id.toLowerCase();
        },
      );
      return new SessionCardsInput(
        request,
        terms.map((t) => t.trim()).filter(Boolean),
        [...new Set(sessions)],
        ClientSession.read(f),
        f.optionalInteger('budget', SessionCardsInput.BUDGET_MIN, SessionCardsInput.BUDGET_MAX),
        f.optionalText('person', SessionCardsInput.PERSON_MAX)?.trim() || null,
        f.optionalText('before', SessionCardsInput.BEFORE_MAX)?.trim() || null,
      );
    });
  }
}
