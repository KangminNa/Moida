import { type ChooseRole, type PackFor, PlanCards, PlanPack } from '@moida/transcript';
import { BaseRequest, type RequestFields } from '../../platform';
import { SessionTarget } from '../read/session-read.input';
import { ClientSession } from './client-session';

/** 빠른 모델이 고른 회차 하나 (C5a, 중요한 것부터) */
export type ChosenTurn = { sessionId: string; n: number; role: ChooseRole; why: string };

// context 계획 C2의 입력 (docs/세션.md 10장). 러너가 본 작업 앞에서, Moda가 일하는 중에 부른다

/**
 * session_plan { request, terms?, targets?, since?, until?, cwd?, limit?, for?, budget?, pins?, chosen?, client_session? }
 * for · budget(C3b): 묶음 글의 일 종류와 글자 예산 (넘기지 않으면 관리자가 정한 값, C4b)
 * pins(C4a): 사람이 입력의 @로 넣은 세션 "<session_id>" 또는 회차 "<session_id>#<n>" (3개까지, 러너가 말의 context에서 옮긴다)
 * chosen(C5a): 빠른 모델이 카드(session_cards)를 보고 고른 회차 (10개까지). 있으면 점수를 매기지 않는다. 빈 목록은 "볼 세션 없음"
 * client_session(F1): 사람의 도구가 지금 하는 세션. 있으면 기기가 부른 계획도 남긴다
 * request는 사람의 말 그대로 (길면 앞 500자만 남긴다: 러너가 자르지 않아도 되게)
 */
export class SessionPlanInput extends BaseRequest {
  static readonly REQUEST_MAX = 500;
  static readonly LIMIT_MAX = 20;
  /** Moda가 늘린 낱말 · 대상 (① 해석) */
  static readonly TERMS_MAX = 12;

  private constructor(
    readonly request: string,
    readonly terms: readonly string[],
    readonly targets: readonly SessionTarget[],
    readonly since: Date | null,
    readonly until: Date | null,
    readonly cwd: string | null,
    readonly limit: number,
    readonly kind: PackFor,
    /** 넘기지 않았으면 null (SessionBudgetQuery.nowOf) */
    readonly budget: number | null,
    readonly pins: readonly { sessionId: string; n: number | null }[],
    /** 넘기지 않았으면 null (점수로 고른다) */
    readonly chosen: readonly ChosenTurn[] | null,
    readonly client: ClientSession | null,
  ) {
    super();
  }

  static readonly SESSION = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  static readonly ROLES: readonly ChooseRole[] = ['now', 'decided', 'ref'];
  static readonly WHY_MAX = 200;
  static readonly PINS_MAX = PlanPack.PINS;
  private static readonly PIN = /^([0-9a-f-]{36})(?:#([1-9][0-9]{0,8}))?$/i;

  static readonly FOR = Object.keys(PlanPack.BUDGET) as PackFor[];

  static fromTool(raw: unknown): SessionPlanInput {
    return BaseRequest.read(raw, (f) => {
      const request = f.text('request', 4000).trim();
      if (!request) f.reject('request', '필수 문자열이에요');
      const terms = (f.optionalTextList('terms', SessionPlanInput.TERMS_MAX, 80) ?? [])
        .map((t) => t.trim())
        .filter(Boolean);
      const targets = (
        f.optionalTextList('targets', SessionPlanInput.TERMS_MAX, SessionTarget.MAX + 20) ?? []
      ).map((raw) => {
        const target = SessionTarget.parse(raw);
        if (!target) f.reject('targets', SessionTarget.FORMAT);
        return target as SessionTarget;
      });
      const since = f.optionalDate('since');
      const until = f.optionalDate('until');
      if (since && until && until <= since) f.reject('until', 'since보다 뒤여야 해요');
      const kind = (f.optionalText('for', 20) ?? 'chat') as PackFor;
      if (!SessionPlanInput.FOR.includes(kind))
        f.reject('for', `${SessionPlanInput.FOR.join(' · ')} 중 하나예요`);
      const pins = (f.optionalTextList('pins', SessionPlanInput.PINS_MAX, 50) ?? []).map((raw) => {
        const m = SessionPlanInput.PIN.exec(raw.trim());
        if (!m) f.reject('pins', '"<session_id>" 또는 "<session_id>#<회차>"예요');
        return { sessionId: (m?.[1] ?? '').toLowerCase(), n: m?.[2] ? Number(m[2]) : null };
      });
      return new SessionPlanInput(
        request.slice(0, SessionPlanInput.REQUEST_MAX),
        terms,
        targets,
        since,
        until,
        f.optionalText('cwd', 500),
        f.optionalInteger('limit', 1, SessionPlanInput.LIMIT_MAX) ?? SessionPlanInput.LIMIT_MAX,
        kind,
        f.optionalInteger('budget', PlanPack.MIN, PlanPack.MAX),
        pins,
        SessionPlanInput.chosenOf(raw, f),
        ClientSession.read(f),
      );
    });
  }

  private static chosenOf(raw: unknown, f: RequestFields): ChosenTurn[] | null {
    if ((raw as { chosen?: unknown } | null)?.chosen == null) return null;
    return f.nestedList('chosen', PlanCards.PICK_TURNS).map((c) => {
      const role = c.text('role', 10) as ChooseRole;
      if (!SessionPlanInput.ROLES.includes(role))
        c.reject('role', `${SessionPlanInput.ROLES.join(' · ')} 중 하나예요`);
      return {
        sessionId: c.uuid('session_id'),
        n: c.integer('n', 1, 2_147_483_647),
        role,
        why: (c.optionalText('why', SessionPlanInput.WHY_MAX) ?? '').replace(/\s+/g, ' ').trim(),
      };
    });
  }
}

/** session_related { session_id, limit? } · GET api/sessions/:id/related */
export class SessionRelatedInput extends BaseRequest {
  static readonly LIMIT_MAX = 10;

  private constructor(
    readonly sessionId: string,
    readonly limit: number,
  ) {
    super();
  }

  static fromTool(raw: unknown): SessionRelatedInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new SessionRelatedInput(
          f.uuid('session_id'),
          f.optionalInteger('limit', 1, SessionRelatedInput.LIMIT_MAX) ??
            SessionRelatedInput.LIMIT_MAX,
        ),
    );
  }

  static fromParam(id: unknown): SessionRelatedInput {
    return BaseRequest.read(
      { session_id: id },
      (f) => new SessionRelatedInput(f.uuid('session_id'), SessionRelatedInput.LIMIT_MAX),
    );
  }
}

/** GET api/sessions/uses?chat_id= : 대화 하나에서 Moda가 고른 것 · 읽은 것 */
export class SessionUsesInput extends BaseRequest {
  private constructor(readonly chatId: string) {
    super();
  }

  static fromQuery(query: unknown): SessionUsesInput {
    return BaseRequest.read(query, (f) => new SessionUsesInput(f.uuid('chat_id')));
  }
}

/** GET api/sessions/plan-stats?for=chat (C3c): 일 종류마다의 계획 성적 */
export class SessionPlanStatsInput extends BaseRequest {
  private constructor(readonly kind: PackFor) {
    super();
  }

  static fromQuery(query: unknown): SessionPlanStatsInput {
    return BaseRequest.read(query, (f) => {
      const kind = (f.optionalText('for', 20) ?? 'chat') as PackFor;
      if (!SessionPlanInput.FOR.includes(kind))
        f.reject('for', `${SessionPlanInput.FOR.join(' · ')} 중 하나예요`);
      return new SessionPlanStatsInput(kind);
    });
  }
}
