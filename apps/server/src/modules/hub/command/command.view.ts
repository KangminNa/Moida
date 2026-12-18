import type { CommandRevisionRow, CommandRow } from '../hub.tables';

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
  ) {}

  toJSON() {
    return { commands: this.lines.map((l) => new CommandView(l, this.full)) };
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
