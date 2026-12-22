import { PlanCards } from '@moida/transcript';
import { BaseRequest } from '../../platform';
import { SessionPlanInput } from './session-plan.input';

/**
 * session_cards { request, terms?, sessions? } (C5a, docs/세션.md 10장).
 * sessions가 없으면 세션 카드 목록, 있으면(5개까지) 그 세션들의 회차 카드
 */
export class SessionCardsInput extends BaseRequest {
  private constructor(
    readonly request: string,
    readonly terms: readonly string[],
    readonly sessions: readonly string[],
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
      return new SessionCardsInput(request, terms.map((t) => t.trim()).filter(Boolean), [
        ...new Set(sessions),
      ]);
    });
  }
}
