import { BaseRequest, type RequestFields } from '../../platform';
import { HubMessageInput } from '../link/hub-message.input';
import type { HubSessionsState } from './hub-sessions.view';

// 앱의 세션 가져오기 · 저절로 모으기를 웹에서 (L1 2026-12-20, docs/허브.md 5k). 서버는 메모리에만 두고 표에 쓰지 않는다:
// 세션 파일은 그 컴퓨터에 있고, 모은 세션은 session 모듈의 표에 남는다. 여기는 앱이 알린 지금 상태와 웹의 누름뿐이다

/** 앱의 sessions.state: 세션 탭이 보는 것과 같은 모양 (도구마다 셈 · 최근 20개 · 도는 중 · 마지막 결과 · 저절로) */
export class HubSessionsStateInput extends BaseRequest {
  static readonly RECENT_MAX = 20;
  /** 앱이 다루는 AI 도구 (앱 core의 SessionAuto.TOOLS) */
  static readonly TOOLS: readonly string[] = ['claude_code', 'codex'];

  private constructor(readonly state: HubSessionsState) {
    super();
  }

  static from(raw: unknown): HubSessionsStateInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, ['tools', 'recent', 'busy', 'last', 'auto']);
      const body = raw as Record<string, unknown>;
      const tools = f.nestedList('tools', HubSessionsStateInput.TOOLS.length).map((t) => ({
        tool: HubSessionsStateInput.toolOf(t, 'tool'),
        label: t.text('label', 40),
        files: t.integer('files', 0, 10_000_000),
        bytes: t.integer('bytes', 0, Number.MAX_SAFE_INTEGER),
        due: t.integer('due', 0, 10_000_000),
      }));
      const recent = f.nestedList('recent', HubSessionsStateInput.RECENT_MAX).map((r) => ({
        tool: HubSessionsStateInput.toolOf(r, 'tool'),
        name: r.text('name', 200),
        bytes: r.integer('bytes', 0, Number.MAX_SAFE_INTEGER),
        at: r.text('at', 40),
        sent: r.boolean('sent'),
      }));
      const busy = body.busy === null ? null : f.nested('busy');
      const last = body.last === null ? null : f.nested('last');
      const auto = f.nested('auto');
      return new HubSessionsStateInput({
        tools,
        recent,
        busy: busy && {
          done: busy.integer('done', 0, 10_000_000),
          total: busy.integer('total', 0, 10_000_000),
        },
        last: last && {
          at: last.text('at', 40),
          sent: last.integer('sent', 0, 10_000_000),
          same: last.integer('same', 0, 10_000_000),
          failed: last.integer('failed', 0, 10_000_000),
          stopped: last.optionalText('stopped', 300),
        },
        auto: {
          on: auto.boolean('on'),
          since: auto.optionalText('since', 40),
          tools: (
            auto.optionalTextList('tools', HubSessionsStateInput.TOOLS.length, 20) ?? []
          ).filter(HubSessionsStateInput.isTool),
          nextAt: auto.optionalText('nextAt', 40),
          cliToo: auto.boolean('cliToo'),
        },
      });
    });
  }

  private static toolOf(f: RequestFields, name: string): string {
    const tool = f.text(name, 20);
    if (!HubSessionsStateInput.isTool(tool))
      f.reject(name, `${HubSessionsStateInput.TOOLS.join(' · ')} 중 하나여야 해요`);
    return tool;
  }

  static isTool(tool: string): boolean {
    return HubSessionsStateInput.TOOLS.includes(tool);
  }
}

/** 웹의 저절로 모으기 켜기 · 끄기 { on, from?, tools? } → 앱에 sessions.set */
export class HubSessionsAutoInput extends BaseRequest {
  private constructor(
    readonly hubId: string,
    readonly on: boolean,
    /** 처음 켤 때: now(지금부터) · all(옛 세션도). 그 밖은 null */
    readonly from: 'now' | 'all' | null,
    readonly tools: readonly string[] | null,
  ) {
    super();
  }

  static from(id: string, raw: unknown): HubSessionsAutoInput {
    return BaseRequest.read({ ...(raw as object), id }, (f) => {
      const from = f.optionalText('from', 10);
      if (from !== null && from !== 'now' && from !== 'all')
        f.reject('from', 'now · all 중 하나여야 해요');
      const tools = f.optionalTextList('tools', HubSessionsStateInput.TOOLS.length, 20);
      if (tools?.some((t) => !HubSessionsStateInput.isTool(t)))
        f.reject('tools', `${HubSessionsStateInput.TOOLS.join(' · ')}만 고를 수 있어요`);
      return new HubSessionsAutoInput(
        f.uuid('id'),
        f.boolean('on'),
        from as 'now' | 'all' | null,
        tools,
      );
    });
  }

  toJSON() {
    return { on: this.on, from: this.from, tools: this.tools };
  }
}

/** 허브 id 하나 (경로) */
export class HubSessionsIdInput extends BaseRequest {
  private constructor(readonly hubId: string) {
    super();
  }

  static from(id: string): HubSessionsIdInput {
    return BaseRequest.read({ id }, (f) => new HubSessionsIdInput(f.uuid('id')));
  }
}
