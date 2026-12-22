import { BaseRequest, type RequestFields } from '../../platform';
import { HubMessageInput } from '../link/hub-message.input';
import type { CodeChanges, CodePair, CodeShip, CodeSide, CodeTree } from './code.view';

const DIR_MAX = 600;
const PATH_MAX = 4096;
/** 파일의 글자 수 (256KB까지, 바이트는 앱이 센다) */
const TEXT_MAX = 300_000;

function sinceOf(f: RequestFields): string | null {
  const since = f.optionalText('since', 64);
  if (since !== null && !/^[0-9a-f]{40,64}$/.test(since)) f.reject('since', '커밋 id여야 해요');
  return since;
}

/** 비어 있어도 되는 글 (빈 파일) */
function bodyOf(f: RequestFields, raw: unknown, name: string): string {
  const value = (raw as Record<string, unknown> | null)?.[name];
  return value === '' ? '' : f.text(name, TEXT_MAX);
}

/** GET /api/hubs/:id/changes?dir=&since= */
export class CodeChangesInput extends BaseRequest {
  private constructor(
    readonly hubId: string,
    readonly dir: string,
    /** 이 커밋 뒤로 전부. 없으면 커밋 안 한 것 */
    readonly since: string | null,
  ) {
    super();
  }

  static from(id: string, query: unknown): CodeChangesInput {
    return BaseRequest.read(
      { ...(query as object), id },
      (f) => new CodeChangesInput(f.uuid('id'), f.text('dir', DIR_MAX), sinceOf(f)),
    );
  }
}

/** GET /api/hubs/:id/changes/file?dir=&path=&since= · GET /api/hubs/:id/file?dir=&path= */
export class CodeFileInput extends BaseRequest {
  private constructor(
    readonly hubId: string,
    readonly dir: string,
    /** dir에서의 상대 경로 */
    readonly path: string,
    readonly since: string | null,
  ) {
    super();
  }

  static from(id: string, query: unknown): CodeFileInput {
    return BaseRequest.read(
      { ...(query as object), id },
      (f) =>
        new CodeFileInput(
          f.uuid('id'),
          f.text('dir', DIR_MAX),
          f.text('path', PATH_MAX),
          sinceOf(f),
        ),
    );
  }
}

/** GET /api/hubs/:id/tree?dir=&path=&find= : path가 없으면 맨 위, find가 있으면 이름으로 찾기 */
export class CodeTreeInput extends BaseRequest {
  private constructor(
    readonly hubId: string,
    readonly dir: string,
    readonly path: string | null,
    readonly find: string | null,
  ) {
    super();
  }

  static from(id: string, query: unknown): CodeTreeInput {
    return BaseRequest.read(
      { ...(query as object), id },
      (f) =>
        new CodeTreeInput(
          f.uuid('id'),
          f.text('dir', DIR_MAX),
          f.optionalText('path', PATH_MAX),
          f.optionalText('find', 200)?.trim() || null,
        ),
    );
  }
}

/** PUT /api/hubs/:id/file { dir, path, sha, text }: sha는 화면이 본 내용의 것 */
export class CodeSaveInput extends BaseRequest {
  private constructor(
    readonly hubId: string,
    readonly dir: string,
    readonly path: string,
    readonly sha: string,
    readonly text: string,
  ) {
    super();
  }

  static from(id: string, raw: unknown): CodeSaveInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) =>
        new CodeSaveInput(
          f.uuid('id'),
          f.text('dir', DIR_MAX),
          f.text('path', PATH_MAX),
          f.text('sha', 64),
          bodyOf(f, raw, 'text'),
        ),
    );
  }
}

/** POST /api/hubs/:id/changes/discard { dir, paths } */
export class CodeDiscardInput extends BaseRequest {
  private static readonly PATHS_MAX = 200;

  private constructor(
    readonly hubId: string,
    readonly dir: string,
    readonly paths: readonly string[],
  ) {
    super();
  }

  static from(id: string, raw: unknown): CodeDiscardInput {
    return BaseRequest.read({ ...(raw as object), id }, (f) => {
      const paths = f.optionalTextList('paths', CodeDiscardInput.PATHS_MAX, PATH_MAX) ?? [];
      if (paths.length === 0) f.reject('paths', '되돌릴 파일을 골라 주세요');
      return new CodeDiscardInput(f.uuid('id'), f.text('dir', DIR_MAX), paths);
    });
  }
}

/** 앱의 답 가운데 하나 (물은 것에 따라) */
export type CodeValue =
  | CodeChanges
  | CodePair
  | CodeTree
  | { file: CodeSide }
  | { ship: CodeShip }
  | { done: boolean };

/** 앱의 code.state { re, refused, message, value } */
export class CodeStateInput extends BaseRequest {
  private static readonly LIST_MAX = 500;

  private constructor(
    /** 답하는 서버 메시지의 id */
    readonly re: string,
    /** 하지 못한 까닭 */
    readonly refused: string | null,
    readonly message: string | null,
    readonly value: CodeValue | null,
  ) {
    super();
  }

  static from(raw: unknown): CodeStateInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, ['re', 'refused', 'message', 'value']);
      const value = (raw as { value?: unknown } | null)?.value ?? null;
      const refused = f.optionalText('refused', 20);
      if ((value === null) === (refused === null)) f.reject('value', '값과 까닭 중 하나예요');
      return new CodeStateInput(
        f.uuid('re'),
        refused,
        f.optionalText('message', 300),
        value === null ? null : CodeStateInput.answerOf(f.nested('value'), value),
      );
    });
  }

  private static answerOf(f: RequestFields, raw: unknown): CodeValue {
    const has = (key: string) => typeof raw === 'object' && raw !== null && key in raw;
    if (has('files'))
      return {
        branch: f.optionalText('branch', 250),
        files: f.nestedList('files', CodeStateInput.LIST_MAX).map((r) => ({
          path: r.text('path', PATH_MAX),
          kind: CodeStateInput.oneOf(r, 'kind', ['added', 'modified', 'deleted'] as const),
          plus: r.optionalInteger('plus', 0, 100_000_000),
          minus: r.optionalInteger('minus', 0, 100_000_000),
          secret: r.boolean('secret'),
        })),
        more: f.boolean('more'),
      };
    if (has('entries'))
      return {
        entries: f.nestedList('entries', CodeStateInput.LIST_MAX).map((r) => ({
          path: r.text('path', PATH_MAX),
          type: CodeStateInput.oneOf(r, 'type', ['file', 'dir', 'link', 'other'] as const),
          secret: r.boolean('secret'),
        })),
        more: f.boolean('more'),
      };
    if (has('before')) {
      const pair = raw as Record<string, unknown>;
      return {
        before: CodeStateInput.sideOf(f.nested('before'), pair.before),
        after: CodeStateInput.sideOf(f.nested('after'), pair.after),
      };
    }
    if (has('file'))
      return { file: CodeStateInput.sideOf(f.nested('file'), (raw as { file: unknown }).file) };
    if (has('ship')) {
      const ship = (raw as { ship: unknown }).ship;
      return { ship: CodeStateInput.shipOf(f.nested('ship'), ship) };
    }
    return { done: f.boolean('done') };
  }

  private static shipOf(f: RequestFields, raw: unknown): CodeShip {
    const repo = (raw as { repo?: unknown } | null)?.repo ? f.nested('repo') : null;
    return {
      branch: f.optionalText('branch', 250),
      head: f.optionalText('head', 64),
      subject: f.optionalText('subject', 200),
      ahead: f.integer('ahead', 0, 100_000_000),
      pushed: f.boolean('pushed'),
      // 로컬 폴더를 원격으로 둔 저장소는 호스트와 이름이 비어 온다: 올릴 수는 있어도 PR은 만들지 못한다
      repo: repo && {
        host: repo.optionalText('host', 250) ?? '',
        name: repo.optionalText('name', 250) ?? '',
      },
      base: f.optionalText('base', 250),
    };
  }

  private static sideOf(f: RequestFields, raw: unknown): CodeSide {
    const why = f.optionalText('why', 20);
    return {
      text: why === null ? bodyOf(f, raw, 'text') : null,
      sha: f.optionalText('sha', 64),
      why,
    };
  }

  private static oneOf<T extends string>(f: RequestFields, name: string, all: readonly T[]): T {
    const given = f.text(name, 20);
    const found = all.find((v) => v === given);
    if (given && !found) f.reject(name, `${all.join(' · ')} 중 하나여야 해요`);
    return found ?? (all[0] as T);
  }
}
