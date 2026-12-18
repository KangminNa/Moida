import { BaseRequest, type RequestFields } from '../../platform';
import { COMMAND_HAND } from '../hub.tables';
import { ScriptPlanInput } from '../script/script-plan.input';
import type { CommandBody } from './command';
import type { CommandParam } from './command-template.policy';

// 명령 책의 입력 모양 (T8 2026-12-18, docs/허브.md 5e장). MCP 도구는 snake_case, 웹은 camelCase

const WAIT_MAX = 120;

/** 명령의 겉: 칸 · 손 · OS · 틀 (hub_command_save, 큐의 답) */
function bodyOf(f: RequestFields): CommandBody {
  const summary = f.text('summary', 200);
  const params: CommandParam[] = f.optionalNestedList('params', 10).map((p) => {
    const fallback = p.optionalText('default', 500);
    return {
      name: p.text('name', 40),
      summary: p.text('summary', 200),
      required: !p.optionalBoolean('optional'),
      ...(fallback === null ? {} : { default: fallback }),
    };
  });
  for (const p of params)
    if (p.name && !/^[a-z][a-z0-9_]{0,39}$/.test(p.name))
      f.reject('params', '칸 이름은 영어 소문자 · 숫자 · _예요');
  const hands = f.optionalTextList('hands', COMMAND_HAND.length, 20) ?? [];
  if (hands.includes(ScriptPlanInput.OLD_BROWSER)) f.reject('hands', ScriptPlanInput.BROWSER_MOVED);
  // 틀은 hub_run의 script와 같은 규칙으로 본다 (goal은 명령의 설명으로 채워 본다)
  const plan = ScriptPlanInput.parse(f.nested('template'), summary || '명령');
  return {
    summary,
    params,
    hands: hands.length > 0 ? hands : plan.scope.hands,
    systems: f.optionalTextList('systems', 3, 20) ?? [],
    template: plan.template(),
  };
}

/** hub_command_save { name, summary, params?, hands?, systems?, template, from_script_id, note? } */
export class CommandSaveInput extends BaseRequest {
  private constructor(
    readonly name: string,
    readonly body: CommandBody,
    /** 이 판의 근거: 끝까지 해낸(done) 스크립트 */
    readonly fromScriptId: string,
    readonly note: string,
  ) {
    super();
  }

  static fromTool(raw: unknown): CommandSaveInput {
    return BaseRequest.read(raw, (f) => CommandSaveInput.parse(f));
  }

  /** 도구의 칸 · 큐의 답이 같은 모양으로 읽는다 */
  static parse(f: RequestFields): CommandSaveInput {
    return new CommandSaveInput(
      f.text('name', 40),
      bodyOf(f),
      f.uuid('from_script_id'),
      f.optionalText('note', 500) ?? '',
    );
  }
}

/** hub_command_run { name, args?, goal?, hub_id?, request_id, dry_run?, wait_seconds? } */
export class CommandRunInput extends BaseRequest {
  private constructor(
    readonly name: string,
    readonly args: Readonly<Record<string, unknown>>,
    /** 이 부르기로 이룰 것 (없으면 명령의 설명). 큐가 새 판을 만들 때 읽는다 */
    readonly goal: string | null,
    readonly hubId: string | null,
    readonly requestId: string,
    readonly dryRun: boolean,
    readonly waitSeconds: number,
  ) {
    super();
  }

  static fromTool(raw: unknown): CommandRunInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new CommandRunInput(
          f.text('name', 40),
          f.optionalRecord('args'),
          f.optionalText('goal', 500),
          f.optionalText('hub_id', 36) === null ? null : f.uuid('hub_id'),
          f.requestId('request_id'),
          f.optionalBoolean('dry_run'),
          f.optionalInteger('wait_seconds', 0, WAIT_MAX) ?? 30,
        ),
    );
  }
}

/** hub_commands { query?, hand?, name? } · GET api/hub-commands?query=. name이면 그 하나를 틀까지 */
export class CommandFindInput extends BaseRequest {
  private constructor(
    readonly query: string | null,
    readonly hand: string | null,
    readonly name: string | null,
  ) {
    super();
  }

  static fromTool(raw: unknown): CommandFindInput {
    return BaseRequest.read(
      raw ?? {},
      (f) =>
        new CommandFindInput(
          f.optionalText('query', 100),
          f.optionalText('hand', 20),
          f.optionalText('name', 40),
        ),
    );
  }
}

/** POST api/hub-commands/:name/state { on?, pick? } (관리자): 끄고 켜기 · 판 고르기(수) · 고른 판 풀기(null) */
export class CommandStateInput extends BaseRequest {
  private constructor(
    readonly name: string,
    readonly on: boolean | null,
    /** undefined: 그대로, null: 고른 판 풀기, 수: 그 판으로 */
    readonly pick: number | null | undefined,
  ) {
    super();
  }

  static from(name: string, raw: unknown): CommandStateInput {
    return BaseRequest.read({ ...(raw as object), name }, (f) => {
      const body = (raw ?? {}) as Record<string, unknown>;
      const pick = !('pick' in body)
        ? undefined
        : body.pick === null
          ? null
          : f.integer('pick', 1, 100_000);
      const on = 'on' in body && body.on !== null ? f.boolean('on') : null;
      return new CommandStateInput(f.text('name', 40), on, pick);
    });
  }
}
