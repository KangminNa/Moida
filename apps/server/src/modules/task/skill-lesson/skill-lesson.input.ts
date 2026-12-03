import { BaseRequest } from '../../platform';

/**
 * MCP propose_lesson { skill, body, replaces? } (작업 토큰, Moida 2 S4c). 모양만 본다:
 * 스킬이 있는지 · 같은 교훈인지 · 바꿀 수 있는 줄인지는 서비스와 SkillLesson이 본다
 */
export class ProposeLessonInput extends BaseRequest {
  /** 한 번에 바꾸는(합치는) 줄 수 */
  static readonly REPLACES_MAX = 5;

  private constructor(
    readonly skill: string,
    readonly body: string,
    readonly replaces: readonly string[],
  ) {
    super();
  }

  static from(raw: unknown): ProposeLessonInput {
    return BaseRequest.read(raw, (f) => {
      const replaces = f.optionalTextList('replaces', ProposeLessonInput.REPLACES_MAX, 50) ?? [];
      for (const name of replaces)
        if (!/^[a-z0-9][a-z0-9-]{0,39}\/L[1-9][0-9]{0,5}$/.test(name))
          f.reject('replaces', '교훈 이름(<스킬>/L<번호>)이에요');
      return new ProposeLessonInput(f.text('skill', 40), f.text('body', 600), replaces);
    });
  }
}

/** 관리자가 콘솔에서 교훈을 쓴다 (POST api/lessons { skill, body }) */
export class WriteLessonInput extends BaseRequest {
  private constructor(
    readonly skill: string,
    readonly body: string,
  ) {
    super();
  }

  static from(raw: unknown): WriteLessonInput {
    return BaseRequest.read(
      raw,
      (f) => new WriteLessonInput(f.text('skill', 40), f.text('body', 600)),
    );
  }
}

/** 관리자가 교훈을 내리거나 되살린다 (PATCH api/lessons/:id { status, version }) */
export class LessonStatusInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly status: string,
  ) {
    super();
  }

  static from(id: string, raw: unknown): LessonStatusInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) => new LessonStatusInput(f.uuid('id'), f.version(), f.text('status', 20)),
    );
  }
}
