import { BaseRequest } from '../../platform';
import { PAGE_SHOT_SIDE } from '../hub.tables';
import type { PageShotFacts } from './page-shot';

/** POST api/hub/page-shots?script=&about={JSON} (앱). 본문은 사진 그대로 */
export class PageShotUploadInput extends BaseRequest {
  private static readonly COUNT_MAX = 100_000;

  private constructor(
    readonly scriptId: string,
    readonly facts: PageShotFacts,
  ) {
    super();
  }

  static from(query: unknown): PageShotUploadInput {
    const q = (query ?? {}) as Record<string, unknown>;
    const about = PageShotUploadInput.parse(q.about);
    return BaseRequest.read({ ...about, script: q.script }, (f) => {
      const given = f.text('side', 10);
      const side = PAGE_SHOT_SIDE.find((s) => s === given);
      if (!side) f.reject('side', `${PAGE_SHOT_SIDE.join(' · ')} 중 하나여야 해요`);
      const path = f.text('path', 300);
      if (!path.startsWith('/')) f.reject('path', '/로 시작해야 해요');
      const max = PageShotUploadInput.COUNT_MAX;
      return new PageShotUploadInput(f.uuid('script'), {
        side: side ?? 'after',
        path,
        width: f.integer('width', 1, 10_000),
        height: f.integer('height', 1, 10_000),
        wide: f.integer('wide', 0, max),
        status: f.optionalInteger('status', 0, 999),
        errors: f.integer('errors', 0, max),
        blocked: f.integer('blocked', 0, max),
        more: about.more === true,
        note: f.optionalText('note', 120),
      });
    });
  }

  private static parse(raw: unknown): Record<string, unknown> {
    try {
      const about: unknown = JSON.parse(String(raw));
      return typeof about === 'object' && about !== null ? { ...about } : {};
    } catch {
      return {};
    }
  }
}

/** 대화 하나(?chat=) · 사진 하나(:id) */
export class PageShotIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: unknown): PageShotIdInput {
    return BaseRequest.read({ id }, (f) => new PageShotIdInput(f.uuid('id')));
  }
}
