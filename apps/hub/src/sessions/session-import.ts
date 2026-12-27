import {
  type PushCaller,
  PushedFiles,
  type SessionFile,
  SessionFiles,
  SessionUploader,
  type Tool,
  UploadFailed,
} from '@moida/transcript';

/** 도구 하나의 세션 파일: 모두 몇 개 · 몇 바이트 · 아직 보내지 않은(바뀐) 것 몇 개 */
export interface SessionToolCount {
  readonly tool: Tool;
  readonly label: string;
  readonly files: number;
  readonly bytes: number;
  readonly due: number;
}

/** 최근 세션 한 줄 (앱 화면의 목록) */
export interface SessionRow {
  readonly tool: Tool;
  readonly name: string;
  readonly bytes: number;
  readonly at: string;
  readonly sent: boolean;
}

/** 마지막 가져오기의 결과 */
export interface ImportTally {
  readonly at: string;
  readonly sent: number;
  readonly same: number;
  readonly failed: number;
  /** 서버 · 망의 실패로 멈췄으면 까닭 한 줄 */
  readonly stopped: string | null;
}

/** 가져올 범위 (저절로 모으기, B1). 비우면 전부 */
export interface ImportRange {
  /** 이 때(ISO) 뒤에 바뀐 파일만 */
  readonly since?: string | null;
  readonly tools?: readonly Tool[];
}

export interface SessionsView {
  readonly tools: readonly SessionToolCount[];
  readonly recent: readonly SessionRow[];
  /** 가져오는 중이면 몇 개 중 몇 개 */
  readonly busy: { readonly done: number; readonly total: number } | null;
  readonly last: ImportTally | null;
}

// 이 컴퓨터의 Claude Code · Codex 세션을 알아보고 서버로 가져온다 (T6, docs/세션.md 3c).
// 찾기 · 이어 보내기는 CLI(moida session push)와 같은 @moida/transcript 코드. 다른 점:
//   열쇠는 허브 기기 토큰 (따로 세션 기기를 만들지 않는다) · 보낸 자리는 서버 · 기기마다 따로 기억 (pushed)
//   가져오기는 앱 화면에서 사람이 누를 때만. 내용은 읽어 보내기만 하고 허브에는 남기지 않는다
export class SessionImport {
  static readonly RECENT = 8;
  private static readonly PARALLEL = 2;
  private busy: { done: number; total: number } | null = null;
  private last: ImportTally | null = null;
  private found: SessionFile[] = [];
  private titleOf: (f: SessionFile) => string | null = () => null;

  constructor(
    private readonly files: SessionFiles,
    private readonly pushed: () => PushedFiles | null,
    private readonly caller: PushCaller,
    private readonly changed: (view: SessionsView) => void,
    /** 모으지 않을 폴더의 세션인가 (O5a, SessionSkip) */
    private readonly skips: (file: SessionFile) => boolean = () => false,
    /** 세션을 연 폴더의 저장소 (되풀이된 지적이 같은 저장소에 붙게, docs/세션.md 12장) */
    private readonly repoOf: (file: SessionFile) => string | null = () => null,
  ) {}

  /** 파일을 다시 찾고 화면에 알린다 */
  scan(): SessionsView {
    this.found = this.files.find().filter((f) => !this.skips(f));
    this.titleOf = this.titles();
    return this.post();
  }

  /**
   * 아직 보내지 않았거나 바뀐 세션을 모두 보낸다. 이미 도는 중이면 그대로.
   * 저절로 모으기(B1)는 범위를 준다: since보다 오래 바뀌지 않은 파일 · tools 밖의 도구는 건너뛴다
   */
  async run(range: ImportRange = {}): Promise<ImportTally | null> {
    const pushed = this.pushed();
    if (this.busy || !pushed) return null;
    this.scan();
    const titles = this.titleOf;
    const since = range.since ? new Date(range.since).getTime() : null;
    const inRange = this.found.filter(
      (f) =>
        (!range.tools || range.tools.includes(f.tool)) &&
        (since === null || f.mtime.getTime() >= since),
    );
    const due = inRange.filter((f) => !pushed.same(f, titles(f)));
    const same = inRange.length - due.length;
    const uploader = new SessionUploader(this.caller, pushed, () => {}, this.repoOf);
    const busy = { done: 0, total: due.length };
    this.busy = busy;
    this.post();
    let sent = 0;
    let failed = 0;
    let stopped: string | null = null;
    let next = 0;
    const worker = async () => {
      while (stopped === null && next < due.length) {
        const file = due[next++] as SessionFile;
        // 보내는 사이에 뺀 폴더
        if (this.skips(file)) continue;
        try {
          if ((await uploader.push(file, titles(file))) !== 'same') sent++;
        } catch (error) {
          if (!(error instanceof UploadFailed)) {
            stopped ??= (error as Error).message.slice(0, 200);
            return;
          }
          failed++;
        }
        busy.done++;
        this.post();
      }
    };
    try {
      await Promise.all(Array.from({ length: SessionImport.PARALLEL }, worker));
    } finally {
      this.busy = null;
    }
    this.last = { at: new Date().toISOString(), sent, same, failed, stopped };
    this.post();
    return this.last;
  }

  view(): SessionsView {
    const pushed = this.pushed();
    const titles = this.titleOf;
    const sent = (f: SessionFile) => pushed?.same(f, titles(f)) ?? false;
    const tools = (['claude_code', 'codex'] as const).map((tool) => {
      const mine = this.found.filter((f) => f.tool === tool);
      return {
        tool,
        label: SessionFiles.LABEL[tool],
        files: mine.length,
        bytes: mine.reduce((n, f) => n + f.bytes, 0),
        due: mine.filter((f) => !sent(f)).length,
      };
    });
    const recent = this.found
      .filter((f) => !f.key.includes('/subagents/'))
      .sort((a, b) => b.mtime.getTime() - a.mtime.getTime())
      .slice(0, SessionImport.RECENT)
      .map((f) => ({
        tool: f.tool,
        name: titles(f) ?? SessionImport.nameOf(f),
        bytes: f.bytes,
        at: f.mtime.toISOString(),
        sent: sent(f),
      }));
    return { tools, recent, busy: this.busy ? { ...this.busy } : null, last: this.last };
  }

  /** 제목이 없는 세션의 이름: Claude Code는 프로젝트 폴더(-home-me-app → app), Codex는 파일 이름의 날짜 */
  static nameOf(file: SessionFile): string {
    if (file.tool === 'claude_code') {
      const folder = file.key.split('/')[1] ?? file.key;
      return folder.split('-').filter(Boolean).at(-1) ?? folder;
    }
    const at = /rollout-(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})/.exec(file.key);
    return at ? `${at[1]} ${at[2]}:${at[3]}` : (file.key.split('/').at(-1) ?? file.key);
  }

  /** Codex의 바깥 제목 (session_index.jsonl) */
  private titles(): (f: SessionFile) => string | null {
    const all = this.files.codexTitles();
    return (f) => {
      const id = f.tool === 'codex' ? SessionFiles.codexId(f) : null;
      return id ? (all.get(id) ?? null) : null;
    };
  }

  private post(): SessionsView {
    const view = this.view();
    this.changed(view);
    return view;
  }
}
