// 처리 단계별 실패 (docs/객체설계.md 3장).
// 진입 계층(ErrorFilter, MCP 도구)은 status와 toJSON()만 보고 응답을 만든다.

export abstract class DomainError extends Error {
  abstract readonly code: string;
  abstract readonly status: number;

  /**
   * 보안 기록에 이미 남겼다 (로그인 실패처럼 모듈이 사건으로 직접 남긴 것).
   * 오류 필터가 같은 일을 "거부된 접근"으로 한 번 더 남기지 않게 한다
   */
  recorded = false;
  /** 화면이 경우를 가르는 까닭 (같은 status의 다른 뜻: 예: consent_required · quota_exceeded. 응답의 reason). 없으면 싣지 않는다 */
  why: string | null = null;

  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }

  /** 보안 기록에 남겼다고 표시한다 (던지기 전에) */
  markRecorded(): this {
    this.recorded = true;
    return this;
  }

  /** 화면이 가를 까닭을 붙인다 (던지기 전에) */
  because(reason: string): this {
    this.why = reason;
    return this;
  }

  toJSON(): object {
    return this.why === null
      ? { code: this.code, message: this.message }
      : { code: this.code, message: this.message, reason: this.why };
  }
}

/** ① 인증: 누가 요청했는지 알 수 없음 */
export class Unauthenticated extends DomainError {
  readonly code = 'unauthenticated';
  readonly status = 401;
}

/** ② 요청 해석: 필드의 모양이 틀림. 틀린 필드를 모두 모아서 알려준다 */
export class InvalidRequest extends DomainError {
  readonly code = 'invalid_request';
  readonly status = 400;

  constructor(readonly fields: ReadonlyMap<string, string>) {
    super(`요청 형식을 확인해 주세요: ${[...fields.keys()].join(', ')}`);
  }

  override toJSON(): object {
    return { ...super.toJSON(), fields: Object.fromEntries(this.fields) };
  }
}

/** ② 요청 해석: 본문이 한도보다 큼 */
export class TooLarge extends DomainError {
  readonly code = 'too_large';
  readonly status = 413;
}

/** ② 요청 해석: 받지 않는 파일 형식 */
export class UnsupportedType extends DomainError {
  readonly code = 'unsupported_type';
  readonly status = 415;
}

/** ③ 권한: 요청자에게 그 권한이 없음 */
export class Forbidden extends DomainError {
  readonly code = 'forbidden';
  readonly status = 403;

  constructor(
    readonly scope: string,
    message = `'${scope}' 권한으로만 할 수 있어요`,
  ) {
    super(message);
  }

  override toJSON(): object {
    return { ...super.toJSON(), scope: this.scope };
  }
}

/** ③ 권한: 짧은 시간에 너무 많이 시도함 (설치 코드 찔러보기 등) */
export class TooManyRequests extends DomainError {
  readonly code = 'too_many_requests';
  readonly status = 429;
}

/** ④ 불러오기: 대상이 없음 */
export class NotFound extends DomainError {
  readonly code = 'not_found';
  readonly status = 404;
}

/** ④ 불러오기: 있었지만 끝난 것 (쓴 초대 링크, 시간이 지난 초대 링크) */
export class Gone extends DomainError {
  readonly code = 'gone';
  readonly status = 410;
}

/** ⑤ 규칙: 그사이 다른 쪽이 먼저 바꿈 (version 불일치) */
export class Conflict extends DomainError {
  readonly code = 'conflict';
  readonly status = 409;
}

/**
 * ⑤ 규칙: 요청자가 본 version이 낡았다 (다시 읽으면 풀린다). 응답에 `stale: true`를 싣는다.
 * 409가 다른 뜻(이름이 겹침 · 남은 것이 있어 못 지움)인 Conflict와 화면이 가를 수 있게: 화면은 낡은 version일 때만
 * 자기 말("이미 바뀐 …")로 바꾸고, 나머지 409는 서버의 문구를 그대로 보인다 (웹 useAction의 conflict)
 */
export class StaleVersion extends Conflict {
  override toJSON(): object {
    return { ...super.toJSON(), stale: true };
  }
}

/** ⑤ 규칙: 도메인 규칙에 어긋남 */
export class RuleViolation extends DomainError {
  readonly code = 'rule_violation';
  readonly status = 422;

  /** problems: 어긋난 곳 목록 (앱 코드 규칙처럼 한 번에 여럿을 알릴 때). 비면 응답에 싣지 않는다 */
  constructor(
    message: string,
    readonly problems: readonly string[] = [],
  ) {
    super(message);
  }

  override toJSON(): object {
    return this.problems.length === 0
      ? super.toJSON()
      : { ...super.toJSON(), problems: this.problems };
  }
}

/** ⑥ 저장: DB가 시간 제한에 걸림 (잠금 대기 · 긴 쿼리, Database.LIMITS). 잠시 뒤 다시 하면 된다 */
export class Busy extends DomainError {
  readonly code = 'busy';
  readonly status = 503;

  constructor() {
    super('처리가 밀려 있어요. 잠시 뒤 다시 해 주세요');
  }
}

/** 외부 서비스(GitHub, SMTP 등)가 실패함 */
export class ExternalFailure extends DomainError {
  readonly code = 'external_failure';
  readonly status = 502;
}
