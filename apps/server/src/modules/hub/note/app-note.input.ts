import { BaseRequest, InvalidRequest } from '../../platform';
import { CommandTidyAnswerInput } from '../command/command-tidy.input';
import { HubMessageInput } from '../link/hub-message.input';
import { AppFeature, type FeatureText } from './app-feature';
import { featureText } from './app-feature.input';
import { AppNote } from './app-note';
import type { TrailEnd } from './app-trail';

// 앱별 사용법의 입력 (V3b 2026-12-22, docs/허브.md 5r장). 자리와 글의 규칙은 AppPlacePolicy · AppNote가 본다

/** 앱의 app.trail { scriptId, app?, site?, ok, stuck, noteRevision?, feature?, featureRevision?, turns, ms, trail } */
export class AppTrailInput extends BaseRequest {
  static readonly TURNS_MAX = 40;
  static readonly ACTS_MAX = 6;
  private static readonly KEYS = [
    'scriptId',
    'app',
    'site',
    'ok',
    'stuck',
    'noteRevision',
    'feature',
    'featureRevision',
    'turns',
    'ms',
    'trail',
  ];
  private static readonly ACT_KEYS = ['kind', 'key', 'on', 'where', 'failed'];

  private constructor(
    readonly app: string,
    readonly site: string,
    readonly end: TrailEnd,
  ) {
    super();
  }

  static from(raw: unknown): AppTrailInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, AppTrailInput.KEYS);
      const trail = f.nestedList('trail', AppTrailInput.TURNS_MAX).map((t, i) => ({
        say: t.optionalText('say', 80) ?? '',
        acts: t.optionalNestedList('acts', AppTrailInput.ACTS_MAX).map((a, j) => {
          // 친 글 같은 모르는 칸이 있으면 조용히 버리지 않고 거절한다
          HubMessageInput.only(a, AppTrailInput.actAt(raw, i, j), AppTrailInput.ACT_KEYS);
          const key = a.optionalText('key', 40);
          const on = a.optionalText('on', 80);
          const where = a.optionalText('where', 20);
          const failed = a.optionalText('failed', 200);
          return {
            kind: a.text('kind', 20),
            ...(key ? { key } : {}),
            ...(on ? { on } : {}),
            ...(where ? { where } : {}),
            ...(failed ? { failed } : {}),
          };
        }),
      }));
      return new AppTrailInput(
        f.optionalText('app', 100) ?? '',
        f.optionalText('site', 253) ?? '',
        {
          scriptId: f.uuid('scriptId'),
          ok: f.boolean('ok'),
          stuck: f.boolean('stuck'),
          noteRevision: f.optionalInteger('noteRevision', 1, 1_000_000),
          feature: f.optionalText('feature', AppFeature.NAME_MAX) ?? '',
          featureRevision: f.optionalInteger('featureRevision', 1, 1_000_000),
          turns: f.integer('turns', 0, 1000),
          ms: f.integer('ms', 0, 24 * 60 * 60 * 1000),
          trail,
        },
      );
    });
  }

  private static actAt(raw: unknown, turn: number, act: number): unknown {
    return (raw as { trail: { acts: unknown[] }[] }).trail[turn]?.acts[act];
  }
}

/** 웹의 PUT api/app-notes/:id { lines, revision }. revision은 사람이 보고 고친 판 */
export class AppNoteEditInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly lines: readonly string[],
    readonly revision: number,
  ) {
    super();
  }

  static from(id: string, raw: unknown): AppNoteEditInput {
    return BaseRequest.read({ ...(raw as object), id }, (f) => {
      const lines = f.optionalTextList('lines', AppNote.LINES_MAX, AppNote.LINE_MAX);
      if (lines === null) f.reject('lines', '사용법을 적어 주세요');
      return new AppNoteEditInput(f.uuid('id'), lines ?? [], f.integer('revision', 1, 1_000_000));
    });
  }
}

/** 웹의 POST api/app-notes/:id/state { on?, pick? }. pick은 판 번호, null이면 고정 풀기 */
export class AppNoteStateInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly on: boolean | null,
    readonly pick: number | null | undefined,
  ) {
    super();
  }

  static from(id: string, raw: unknown): AppNoteStateInput {
    return BaseRequest.read({ ...(raw as object), id }, (f) => {
      const body = (raw ?? {}) as { on?: unknown; pick?: unknown };
      if (body.on === undefined && body.pick === undefined) f.reject('on', 'on이나 pick을 적어요');
      return new AppNoteStateInput(
        f.uuid('id'),
        body.on === undefined ? null : f.boolean('on'),
        body.pick === undefined ? undefined : f.optionalInteger('pick', 1, 1_000_000),
      );
    });
  }
}

/** 웹의 GET api/app-notes/:id/revisions */
export class AppNoteIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: string): AppNoteIdInput {
    return BaseRequest.read({ id }, (f) => new AppNoteIdInput(f.uuid('id')));
  }
}

/** 정리한 답: 바뀐 것만 온다. 둘 다 null · 빈 목록이면 남기지 않는다 */
export interface TidyDecision {
  readonly lines: readonly string[] | null;
  readonly features: readonly ({ readonly name: string } & FeatureText)[];
  readonly note: string;
}

/** hub_note_answer { id, text?, error? }: 모델의 답 글 그대로 */
export class AppNoteAnswerInput extends BaseRequest {
  static readonly TEXT_MAX = 12_000;
  /** 일 하나에서 나오는 카드 */
  static readonly FEATURES_MAX = 2;

  private constructor(
    readonly id: string,
    readonly text: string | null,
    readonly error: string | null,
  ) {
    super();
  }

  static fromTool(raw: unknown): AppNoteAnswerInput {
    return BaseRequest.read(raw, (f) => {
      const text = f.optionalText('text', AppNoteAnswerInput.TEXT_MAX);
      const error = f.optionalText('error', 300);
      if ((text === null) === (error === null)) f.reject('text', 'text나 error 하나만');
      return new AppNoteAnswerInput(f.uuid('id'), text, error);
    });
  }

  /**
   * {"action":"skip","note"} 또는 {"action":"save","lines"?:[…],"features"?:[{name, when, steps, done}],"note"}.
   * 모양이 틀리면 InvalidRequest
   */
  decide(): TidyDecision {
    const skip = (note: string): TidyDecision => ({ lines: null, features: [], note });
    if (this.error !== null) return skip(`풀지 못함: ${this.error}`);
    const body = CommandTidyAnswerInput.jsonOf(this.text ?? '');
    const note = typeof body.note === 'string' ? body.note.slice(0, 500) : '';
    if (body.action === 'skip') return skip(note || '새로 안 것이 없음');
    if (body.action !== 'save')
      throw new InvalidRequest(new Map([['action', 'save나 skip이에요']]));
    return BaseRequest.read(body, (f) => {
      const lines = f.optionalTextList('lines', AppNote.LINES_MAX, AppNote.LINE_MAX);
      const features = f
        .optionalNestedList('features', AppNoteAnswerInput.FEATURES_MAX)
        .map((one) => ({ name: one.text('name', AppFeature.NAME_MAX), ...featureText(one) }));
      if (!lines?.length && features.length === 0) f.reject('lines', '남길 것이 없어요');
      return { lines: lines?.length ? lines : null, features, note };
    });
  }
}

/** GET api/app-notes/outcomes?days= (D1c-1): 최근 며칠의 일을 셀까. 없으면 30일 */
export class AppOutcomeInput extends BaseRequest {
  private static readonly DAYS = 30;

  private constructor(readonly days: number) {
    super();
  }

  static from(query: unknown): AppOutcomeInput {
    const raw = (query as Record<string, unknown> | null)?.days;
    return BaseRequest.read(
      { days: raw === undefined ? AppOutcomeInput.DAYS : Number(raw) },
      (f) => new AppOutcomeInput(f.integer('days', 1, 90)),
    );
  }
}
