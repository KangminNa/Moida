import { BaseRequest, type RequestFields } from '../../platform';
import type { FeedSetup } from './feed';

// API 수집 입력 (docs/검색.md 13f, 관리자). 서비스 키는 쓰기만 한다 (읽어 가는 길이 없다)

function setupOf(f: RequestFields): FeedSetup {
  return {
    name: f.text('name', 60),
    url: f.text('url', 2000),
    itemsPath: f.optionalText('itemsPath', 200) ?? '',
    fields: Object.fromEntries(f.textMap('fields', 300)),
    kind: f.text('kind', 20),
    sourceName: f.text('sourceName', 200),
    license: f.optionalText('license', 60) ?? '',
  };
}

/** API 수집 더하기 { requestId, topicId, name, url, key?, itemsPath, fields, kind, sourceName, license } */
export class FeedAddInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly topicId: string,
    readonly setup: FeedSetup,
    readonly key: string | null,
  ) {
    super();
  }

  static from(raw: unknown): FeedAddInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new FeedAddInput(
          f.text('requestId', 200),
          f.uuid('topicId'),
          setupOf(f),
          f.optionalText('key', 1000),
        ),
    );
  }
}

/** API 수집 바꾸기 { version, status?, setup 칸들?, key? } (key는 주면 바꾸고, 빈 글이면 지운다) */
export class FeedChangeInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly status: string | null,
    readonly setup: FeedSetup | null,
    readonly key: string | null,
  ) {
    super();
  }

  static from(id: string, raw: unknown): FeedChangeInput {
    const body = (raw ?? {}) as Record<string, unknown>;
    return BaseRequest.read(
      { ...body, id },
      (f) =>
        new FeedChangeInput(
          f.uuid('id'),
          f.version(),
          f.optionalText('status', 20),
          'url' in body ? setupOf(f) : null,
          typeof body.key === 'string' ? (f.optionalText('key', 1000) ?? '') : null,
        ),
    );
  }
}

/** API 수집 하나 (지금 돌려 보기) */
export class FeedIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: string): FeedIdInput {
    return BaseRequest.read({ id }, (f) => new FeedIdInput(f.uuid('id')));
  }
}
