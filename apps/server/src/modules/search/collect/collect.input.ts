import { BaseRequest } from '../../platform';
import { Card } from '../card/card';
import { SearchInput } from '../query/search.input';
import { COLLECT_STATUS, type CollectStatus, TOPIC_STATUS } from '../search.tables';
import { SubscribeInput } from '../subscription/subscription.input';

// 요청 글 · 수집 · 주제 칸 입력 (docs/검색.md 13e · 17장)

/** 요청 글 { requestId, q } (가입한 사람) */
export class RequestInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly q: string,
  ) {
    super();
  }

  static from(raw: unknown): RequestInput {
    return BaseRequest.read(raw, (f) => {
      const q = f
        .text('q', SearchInput.Q_MAX * 2)
        .replace(/\s+/g, ' ')
        .trim();
      if (q.length === 0) f.reject('q', '질문을 넣어 주세요');
      else if (q.length > SearchInput.Q_MAX) f.reject('q', `${SearchInput.Q_MAX}자 이하여야 해요`);
      return new RequestInput(f.text('requestId', 100), q);
    });
  }
}

/** 수집 하나 (MCP collect_id) */
export class CollectIdInput extends BaseRequest {
  private constructor(readonly collectId: string) {
    super();
  }

  static from(raw: unknown): CollectIdInput {
    return BaseRequest.read(raw, (f) => new CollectIdInput(f.uuid('collect_id')));
  }
}

/** 수집 마치기 { collect_id, category?, region?, note? } (MCP finish_collect) */
export class FinishCollectInput extends BaseRequest {
  static readonly NOTE_MAX = 500;

  private constructor(
    readonly collectId: string,
    readonly category: string,
    readonly region: string,
    readonly note: string,
  ) {
    super();
  }

  static from(raw: unknown): FinishCollectInput {
    return BaseRequest.read(raw, (f) => {
      const region = f.optionalText('region', 10) ?? '';
      if (region !== '' && !/^\d{2,10}$/.test(region))
        f.reject('region', '행정구역 코드(숫자 2~10자리)이거나 비워요');
      return new FinishCollectInput(
        f.uuid('collect_id'),
        (f.optionalText('category', Card.CATEGORY_MAX) ?? '').trim(),
        region,
        f.optionalText('note', FinishCollectInput.NOTE_MAX) ?? '',
      );
    });
  }
}

/** 수집 목록 ?status= (관리자) */
export class CollectListInput extends BaseRequest {
  private constructor(readonly status: CollectStatus | null) {
    super();
  }

  static from(raw: unknown): CollectListInput {
    return BaseRequest.read(raw ?? {}, (f) =>
      f.optionalText('status', 20) === null
        ? new CollectListInput(null)
        : new CollectListInput(SubscribeInput.pick(f, 'status', COLLECT_STATUS)),
    );
  }
}

/** 주제 칸 바꾸기 { status, version } (관리자) */
export class TopicChangeInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly status: string,
    readonly version: number,
  ) {
    super();
  }

  static from(id: string, raw: unknown): TopicChangeInput {
    return BaseRequest.read(
      { ...(raw as Record<string, unknown>), id },
      (f) =>
        new TopicChangeInput(
          f.uuid('id'),
          SubscribeInput.pick(f, 'status', TOPIC_STATUS),
          f.version(),
        ),
    );
  }
}

/** 주제 칸 더하기 { category, region? } (관리자: 바로 켠 칸, 이미 있으면 그 칸) */
export class TopicAddInput extends BaseRequest {
  private constructor(
    readonly category: string,
    readonly region: string,
  ) {
    super();
  }

  static from(raw: unknown): TopicAddInput {
    return BaseRequest.read(
      raw,
      (f) => new TopicAddInput(f.text('category', 30), f.optionalText('region', 10) ?? ''),
    );
  }
}
