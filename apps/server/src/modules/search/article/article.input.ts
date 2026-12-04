import { BaseRequest } from '../../platform';
import type { ArticleBody } from './article-check.policy';

// 글 · 글 일 입력 (docs/검색.md 13b). 모양만 본다: 줄 수 · 길이 · 모집단은 ArticleCheck(도메인)가

/** 글 일 하나 (MCP search_population { write_id }, REST :id) */
export class WriteIdInput extends BaseRequest {
  private constructor(readonly writeId: string) {
    super();
  }

  static from(raw: unknown): WriteIdInput {
    return BaseRequest.read(raw, (f) => new WriteIdInput(f.uuid('write_id')));
  }

  static of(id: string): WriteIdInput {
    return BaseRequest.read({ write_id: id }, (f) => new WriteIdInput(f.uuid('write_id')));
  }
}

/** 글 하나 */
export class ArticleIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: string): ArticleIdInput {
    return BaseRequest.read({ id }, (f) => new ArticleIdInput(f.uuid('id')));
  }
}

/** 지난 글 ?category=&cursor= */
export class ListArticlesInput extends BaseRequest {
  static readonly PAGE = 20;

  private constructor(
    readonly category: string | null,
    readonly before: string | null,
  ) {
    super();
  }

  static from(raw: unknown): ListArticlesInput {
    return BaseRequest.read(raw, (f) => {
      const cursor = f.optionalText('cursor', 40);
      if (cursor !== null && !/^[0-9a-f-]{36}$/.test(cursor)) f.reject('cursor', '모르는 커서예요');
      return new ListArticlesInput(f.optionalText('category', 30), cursor);
    });
  }
}

/** 글 일 목록 (관리자) ?status= */
export class ListWritesInput extends BaseRequest {
  private constructor(readonly status: string | null) {
    super();
  }

  static from(raw: unknown): ListWritesInput {
    return BaseRequest.read(raw, (f) => new ListWritesInput(f.optionalText('status', 10)));
  }
}

/** 글 내기 (MCP save_article) */
export class SaveArticleInput extends BaseRequest {
  /** 받는 글자의 넉넉한 상한 (정확한 한도는 ArticleCheck가 까닭과 함께 알린다) */
  private static readonly LOOSE = 2000;

  private constructor(
    readonly writeId: string,
    readonly requestId: string,
    readonly body: ArticleBody,
  ) {
    super();
  }

  static from(raw: unknown): SaveArticleInput {
    const L = SaveArticleInput.LOOSE;
    return BaseRequest.read(raw, (f) => {
      const items = f.nestedList('items', 30).map((item) => ({
        cardId: item.uuid('card_id'),
        title: item.text('title', L),
        lines: item.optionalTextList('lines', 10, L) ?? [],
      }));
      return new SaveArticleInput(f.uuid('write_id'), f.text('request_id', 100), {
        title: f.text('title', L),
        lead: f.text('lead', L),
        glance: f.optionalTextList('glance', 10, L) ?? [],
        items,
        related: f.optionalTextList('related', 20, 40) ?? [],
        brief: f.optionalTextList('brief', 10, L) ?? [],
      });
    });
  }
}
