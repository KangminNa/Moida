import { BaseRequest, type RequestFields } from '../../platform';

// 찾기 입력의 모양. 뜻(주소가 http · https인지, 끝난 찾기에 다시 쓰는지)은 WebFind가 본다.
// 에이전트의 결과는 화면이 그대로 읽는 모양(camelCase)으로 바꿔 result 칸에 담는다.

/** POST api/web-finds { requestId, q, conditions? } (관리자) */
export class CreateWebFindInput extends BaseRequest {
  static readonly Q_MAX = 200;
  static readonly CONDITIONS_MAX = 8;
  static readonly CONDITION_MAX = 40;

  private constructor(
    readonly requestId: string,
    readonly q: string,
    readonly conditions: readonly string[],
  ) {
    super();
  }

  static from(raw: unknown): CreateWebFindInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new CreateWebFindInput(
          f.requestId(),
          f.text('q', CreateWebFindInput.Q_MAX),
          f.optionalTextList(
            'conditions',
            CreateWebFindInput.CONDITIONS_MAX,
            CreateWebFindInput.CONDITION_MAX,
          ) ?? [],
        ),
    );
  }
}

/** MCP web_find_result (찾기 일의 작업 토큰). done이 false면 중간 결과라 다시 부를 수 있다 */
export class WebFindResultInput extends BaseRequest {
  static readonly CARDS_MAX = 20;
  static readonly DROPPED_MAX = 20;
  static readonly SOURCES_MAX = 20;
  static readonly RELAX_MAX = 6;
  static readonly FACTS_MAX = 6;
  static readonly URL_MAX = 2000;
  static readonly VERIFIED = ['source', 'reviews'] as const;

  private constructor(
    readonly webFindId: string,
    readonly result: Readonly<Record<string, unknown>>,
    readonly done: boolean,
  ) {
    super();
  }

  static fromTool(raw: unknown): WebFindResultInput {
    return BaseRequest.read(raw, (f) => {
      const result = {
        conditions: f
          .optionalNestedList('conditions', CreateWebFindInput.CONDITIONS_MAX)
          .map((c) => ({
            text: c.text('text', CreateWebFindInput.CONDITION_MAX),
            must: c.optionalBoolean('must'),
            assumed: c.optionalBoolean('assumed'),
          })),
        summary: f.optionalText('summary', 600) ?? '',
        cards: f
          .optionalNestedList('cards', WebFindResultInput.CARDS_MAX)
          .map((c) => WebFindResultInput.card(c)),
        dropped: f.optionalNestedList('dropped', WebFindResultInput.DROPPED_MAX).map((d) => ({
          title: d.text('title', 120),
          url: d.text('url', WebFindResultInput.URL_MAX),
          reason: d.text('reason', 120),
        })),
        sources: f.optionalNestedList('sources', WebFindResultInput.SOURCES_MAX).map((s) => ({
          name: s.text('name', 40),
          read: s.optionalInteger('read', 0, 100) ?? 0,
          blocked: s.optionalBoolean('blocked'),
        })),
        relax:
          f.optionalTextList('relax', WebFindResultInput.RELAX_MAX, CreateWebFindInput.Q_MAX) ?? [],
      };
      return new WebFindResultInput(f.uuid('web_find_id'), result, f.boolean('done'));
    });
  }

  /** 카드 하나: 원본 주소 · 사실 칩 · 맞는 까닭 · 화면 그림(browser_read의 읽기 id) · 어디서 확인했는지 */
  private static card(c: RequestFields) {
    const verified = c.text('verified', 10);
    if (!(WebFindResultInput.VERIFIED as readonly string[]).includes(verified))
      c.reject('verified', 'source · reviews 중 하나여야 해요');
    return {
      title: c.text('title', 120),
      source: c.text('source', 40),
      url: c.text('url', WebFindResultInput.URL_MAX),
      facts: c.optionalNestedList('facts', WebFindResultInput.FACTS_MAX).map((x) => ({
        label: x.text('label', 20),
        value: x.text('value', 60),
      })),
      why: c.text('why', 200),
      readId: c.optionalText('read_id', 36) === null ? null : c.uuid('read_id'),
      verified,
    };
  }
}
