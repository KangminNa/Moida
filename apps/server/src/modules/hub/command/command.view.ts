import type {
  CommandFeedbackRow,
  CommandRevisionRow,
  CommandRow,
  HubRow,
  ScriptEventRow,
  ScriptRow,
} from '../hub.tables';

// 명령 책의 읽기 모양 (T8 2026-12-18). Moda(hub_commands) · 관리자 화면 · 허브에 보내는 책이 같은 줄을 쓴다.
// 첫 책의 명령은 쓰이기 전까지 줄이 없어 id가 빈 글자다 (밖에는 null)

/** 명령 하나와 지금 판의 틀 */
export type CommandLine = Readonly<CommandRow> & { readonly template: unknown };

/** 명령 하나 */
export class CommandView {
  constructor(
    private readonly line: CommandLine,
    /** 틀까지 싣는가 (하나를 볼 때 · 허브에 보낼 때) */
    private readonly full: boolean,
  ) {}

  toJSON() {
    const r = this.line;
    return {
      id: r.id === '' ? null : r.id,
      name: r.name,
      summary: r.summary,
      /** [{ name, summary, required, default? }] */
      params: r.params,
      hands: r.hands,
      /** 비면 모든 OS */
      systems: r.systems,
      revision: r.revision,
      /** seed(첫 책) · moda · human */
      createdBy: r.created_by,
      uses: r.uses,
      fails: r.fails,
      /** 최근 다섯 번이 흔들림 (실패 셋 이상): 새 판이 해내기 전까지 빠른 고르기에서 빠진다 */
      shaky: [...r.recent].filter((c) => c === 'x').length >= 3,
      /** 사람이 끈 명령 (부르지 못한다) */
      disabled: r.disabled,
      /** 사람이 고른 판 (큐가 옮기지 않는다) */
      pinned: r.pinned,
      ...(this.full ? { template: r.template } : {}),
    };
  }
}

/** 명령 책 (찾은 것) */
export class CommandBookView {
  constructor(
    private readonly lines: readonly CommandLine[],
    private readonly full: boolean,
    /** 대화가 고른 컴퓨터의 OS. 고르지 않았거나 작업 토큰이 아니면 null */
    private readonly os: HubRow['os'] | null,
  ) {}

  toJSON() {
    return { os: this.os, commands: this.lines.map((l) => new CommandView(l, this.full).toJSON()) };
  }
}

/** 허브에 내려보내는 책 (down 메시지 commands, T8c). 셈 · 상태 없이 부르는 데 필요한 것만 */
export class CommandHubBookView {
  constructor(
    readonly version: string,
    private readonly lines: readonly CommandLine[],
  ) {}

  toJSON() {
    return {
      version: this.version,
      commands: this.lines.map((l) => ({
        name: l.name,
        summary: l.summary,
        params: l.params,
        hands: l.hands,
        revision: l.revision,
        template: l.template,
      })),
    };
  }
}

/** 정리 큐의 한 줄과 그 명령 이름 */
export type CommandQueueLine = Readonly<CommandFeedbackRow> & {
  readonly command_name: string | null;
};

/** 정리 큐 (관리자 화면) */
export class CommandQueueView {
  constructor(private readonly rows: readonly CommandQueueLine[]) {}

  toJSON() {
    return {
      items: this.rows.map((r) => ({
        id: r.id,
        /** recovered(명령이 실패한 뒤 해냄) · new_success(명령 없이 해냄) */
        kind: r.kind,
        /** queued · working · done · skipped */
        state: r.state,
        command: r.command_name,
        revision: r.result_revision,
        note: r.result_note,
        scriptId: r.script_id,
        createdAt: r.created_at.toISOString(),
        settledAt: r.settled_at?.toISOString() ?? null,
      })),
    };
  }
}

/** 명령 하나의 판들 (관리자 화면) */
export class CommandRevisionsView {
  constructor(
    private readonly command: CommandView,
    private readonly revisions: readonly Readonly<CommandRevisionRow>[],
  ) {}

  toJSON() {
    return {
      command: this.command,
      revisions: this.revisions.map((r) => ({
        revision: r.revision,
        template: r.template,
        fromScriptId: r.from_script_id,
        by: r.by,
        note: r.note,
        createdAt: r.created_at.toISOString(),
      })),
    };
  }
}

/** 저장 결과: 새 판이 지금 판이 됐는가 (사람이 고른 판이 있으면 쌓기만) */
export class CommandSavedView {
  constructor(
    private readonly command: CommandView,
    private readonly revision: number,
    private readonly adopted: boolean,
  ) {}

  toJSON() {
    return { command: this.command, revision: this.revision, adopted: this.adopted };
  }
}

/** 큐에서 꺼낸 것 하나 (서버 러너의 hub_command_take). ask는 모델에 그대로 넘기는 JSON 글 */
export class CommandTidyView {
  constructor(
    private readonly item: Readonly<CommandFeedbackRow> | null,
    private readonly script: Readonly<ScriptRow> | null,
    private readonly events: readonly Readonly<ScriptEventRow>[],
    /** recovered: 실패한 그 명령 (틀까지) */
    private readonly command: CommandView | null,
    /** 이미 있는 명령의 이름 · 한 줄 (같은 것을 또 만들지 않게) */
    private readonly book: readonly { name: string; summary: string }[],
  ) {}

  toJSON() {
    const item = this.item;
    const script = this.script;
    if (!item || !script) return { item: null };
    const ask = {
      kind: item.kind,
      script: {
        goal: script.goal,
        plan: script.script,
        summary: script.result_summary,
        events: this.events.map((e) => ({ kind: e.kind, data: e.data })),
      },
      command: this.command,
      book: this.book,
    };
    return { item: { id: item.id, kind: item.kind, ask: JSON.stringify(ask) } };
  }
}

/** 큐의 답을 받은 뒤: done(남김) · skipped(남기지 않음 · 규칙에 막힘) */
export class CommandTidyAnswerView {
  constructor(
    readonly state: 'done' | 'skipped',
    private readonly note: string,
    private readonly saved: { name: string; revision: number } | null,
  ) {}

  toJSON() {
    return { state: this.state, note: this.note, command: this.saved };
  }
}
