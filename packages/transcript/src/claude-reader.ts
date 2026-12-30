import { Reader, type Rec, rec, str } from './reader';
import { LIMIT, TextShape } from './text-shape';

// Claude Code 세션 파일 (~/.claude/projects/<cwd>/<세션>.jsonl)의 줄을 정리본으로 바꾼다.
// 형식은 공개 약속이 아니라 버전마다 칸이 늘어난다: 아래에서 쓰는 칸만 보고, 모르는 type은 센다 (docs/세션.md 3장).
// 확인한 판: Claude Code 2.1.x (2026-12, 실제 파일과 claude-mem · codeg · ccusage의 파서)

/** 알고 버리는 줄 종류: 화면 · 상태 · 비용 · 첨부 기록이라 대화가 아니다 */
const IGNORED = new Set([
  'attachment',
  'file-history-snapshot',
  'progress',
  'last-prompt',
  'mode',
  'cost-state',
  'queue-operation',
  'pr-link',
  'frame-link',
  'api-request-route',
  'data-flow-records',
  'data-flow-incomplete',
  'atis-latch',
  'tools-used',
  'derived-from',
  // 옛 판의 세션 제목 줄 ({"type":"summary","summary":…,"leafUuid":…}). compact 요약이 아니다
  'summary',
]);

/** 사람이 멈춘 표시. 글자 그대로 같을 때만 (사람이 이 말을 인용한 것까지 잡지 않게) */
const INTERRUPTED = /^\[Request interrupted by user( for tool use)?\]$/;

const COMPACT_HEAD = 'This session is being continued';
const COMPACT_TAIL = /\n+Please continue the conversation[\s\S]*$/;

export class ClaudeReader extends Reader {
  private readonly seen = new Set<string>();
  private customTitle = false;
  /** 이 파일이 하위 에이전트의 파일인가 (subagents/agent-*.jsonl). 첫 대화 줄로 정한다 */
  private subagent: boolean | null = null;
  /**
   * 갈라 연 세션(--resume … --fork-session)은 원본의 줄을 새 파일 앞에 그대로 옮겨 적고 시작한다. 그 줄은 원본의 것이라 뺀다.
   * 시작한 시각(첫 queue-operation)보다 앞선 줄이 옮긴 줄이다. 제 대화가 시작되면 null
   */
  private forkedAt: string | null = null;
  private talked = false;

  protected override carry(): unknown {
    const { customTitle, subagent, forkedAt, talked } = this;
    return { customTitle, subagent, forkedAt, talked };
  }

  protected override restore(carry: unknown): void {
    const c = rec(carry);
    this.customTitle = c?.customTitle === true;
    this.subagent = typeof c?.subagent === 'boolean' ? c.subagent : null;
    this.forkedAt = str(c?.forkedAt);
    // 이 칸이 없던 때 읽다 만 파일은 이미 대화를 읽은 것으로 본다
    this.talked = c?.talked !== false;
  }

  /** 갈라 연 세션이 원본에서 옮겨 적은 줄인가 */
  private copied(o: Rec, type: string): boolean {
    if (this.talked) return false;
    const at = str(o.timestamp);
    if (type === 'queue-operation') this.forkedAt ??= at;
    if (str(o.uuid) === null || at === null) return false;
    if (this.forkedAt !== null && at < this.forkedAt) return true;
    this.talked = true;
    this.forkedAt = null;
    return false;
  }

  protected handle(o: Rec): void {
    const type = str(o.type) ?? '?';
    if (this.copied(o, type)) {
      this.counts.duplicates++;
      return;
    }
    this.track(o);
    // 이어 하기(resume)는 앞 기록 전체를 같은 파일에 다시 붙인다: 처음 것만 남긴다 (codeg가 3만 8천 줄 겹침을 봤다)
    const uuid = str(o.uuid);
    if (uuid) {
      if (this.seen.has(uuid)) {
        this.counts.duplicates++;
        return;
      }
      this.seen.add(uuid);
    }
    // 하위 에이전트의 파일(subagents/agent-*.jsonl)은 모든 줄이 isSidechain이고 agentId가 있다: 그 파일은 그대로 읽고
    // 부모 세션을 가리킨다. 본 파일에 섞인 하위 에이전트 줄(옛 판)은 건너뛴다
    if (uuid && this.subagent === null)
      this.subagent = o.isSidechain === true && str(o.agentId) !== null;
    if (this.subagent) this.adopt(o);
    else if (o.isSidechain === true) {
      this.counts.skipped++;
      return;
    }
    const ref = uuid ?? `n${this.counts.records}`;
    if (type === 'user') {
      this.user(o, ref);
      return;
    }
    if (type === 'assistant') {
      this.assistant(o, ref);
      return;
    }
    if (type === 'system') {
      this.system(o, ref);
      return;
    }
    if (type === 'custom-title' || type === 'ai-title') {
      this.title(o, type);
      return;
    }
    if (type === 'attachment' && this.midSay(o, ref)) return;
    if (IGNORED.has(type)) this.counts.skipped++;
    else this.unknown(type);
  }

  /** 하위 에이전트 파일: 세션 id는 agent-<agentId>, 부모는 sessionId */
  private adopt(o: Rec): void {
    const agent = str(o.agentId);
    const parent = str(o.sessionId);
    if (!agent || this.meta.parent) return;
    this.meta.sourceId = `agent-${agent}`;
    if (parent) this.meta.parent = { sourceId: parent, kind: 'subagent' };
  }

  private track(o: Rec): void {
    const at = str(o.timestamp);
    this.touch(at);
    this.meta.sourceId ??= str(o.sessionId);
    this.meta.cwd = str(o.cwd) ?? this.meta.cwd;
    this.meta.branch = str(o.gitBranch) ?? this.meta.branch;
    this.meta.cliVersion = str(o.version) ?? this.meta.cliVersion;
  }

  private title(o: Rec, type: string): void {
    const custom = type === 'custom-title';
    const value = str(custom ? o.customTitle : o.aiTitle);
    if (!value || (!custom && this.customTitle)) return;
    this.customTitle ||= custom;
    this.meta.title = TextShape.firstLine(value, LIMIT.title);
  }

  private user(o: Rec, ref: string): void {
    const at = str(o.timestamp);
    const content = rec(o.message)?.content;
    if (o.isCompactSummary === true) {
      const text = ClaudeReader.compactSummary(TextShape.textOf(content));
      if (text) this.emit('summary', text, LIMIT.summary, at, ref);
      return;
    }
    // 훅이 끼워 넣은 말 (isMeta와 함께 온다)
    if (o.hookText === true) {
      this.signal('hook_note', TextShape.textOf(content).trim(), at, ref);
      return;
    }
    if (o.isMeta === true) {
      this.counts.skipped++;
      return;
    }
    let interrupted = false;
    const blocks = Array.isArray(content) ? content : [content];
    blocks.forEach((block, i) => {
      const at_i = `${ref}:${i}`;
      if (typeof block === 'string') {
        interrupted ||= this.userText(block, at, at_i);
        return;
      }
      const b = rec(block);
      if (b?.type === 'text') interrupted ||= this.userText(String(b.text ?? ''), at, at_i);
      else if (b?.type === 'tool_result') this.result(b, o, at);
    });
    if (o.interruptedByCancel === true && !interrupted)
      this.signal('interrupted', '사람이 멈춤', at, `${ref}:stop`);
  }

  /** 일하는 중에 보낸 사람 말은 첨부 기록(queued_command)으로 남는다. 백그라운드 알림 같은 다른 것이면 false */
  private midSay(o: Rec, ref: string): boolean {
    const a = rec(o.attachment);
    if (a?.type !== 'queued_command' || (a.commandMode ?? 'prompt') !== 'prompt') return false;
    if (a.isMeta === true || o.isMeta === true) return false;
    this.say('user', TextShape.textOf(a.prompt), str(o.timestamp), ref);
    return true;
  }

  /** 사람 말 한 칸. 멈춤 표시면 신호로 바꾸고 true */
  private userText(text: string, at: string | null, ref: string): boolean {
    const found = INTERRUPTED.exec(text.trim());
    if (!found) {
      this.say('user', text, at, ref);
      return false;
    }
    this.signal('interrupted', found[1] ? '도구 쓰는 중 사람이 멈춤' : '사람이 멈춤', at, ref);
    return true;
  }

  /** 도구 결과: 짝인 호출과 합쳐 도구 줄 하나, 그리고 거부 · 실패 · 바꾼 파일 신호 */
  private result(b: Rec, o: Rec, at: string | null): void {
    const id = str(b.tool_use_id) ?? `n${this.counts.records}`;
    const call = this.pending.get(id) ?? { name: 'tool', target: '', at };
    this.pending.delete(id);
    const out = TextShape.textOf(b.content);
    this.toolLine(id, call, out, at);
    const decision = rec(o.permissionDecision)?.decision;
    if (decision === 'reject') {
      const why = str(o.toolDenialKind);
      this.signal(
        'denied',
        `${call.name} 막힘${why ? `: ${why}` : ''}`,
        at,
        `${id}:denied`,
        call.name,
      );
    } else if (b.is_error === true) {
      const head = TextShape.firstLine(out, 120);
      this.signal(
        'tool_error',
        `${call.name} 실패${head ? `: ${head}` : ''}`,
        at,
        `${id}:error`,
        call.name,
      );
    }
    const done = rec(o.toolUseResult);
    const file = str(done?.filePath);
    if (file && done?.structuredPatch !== undefined)
      this.signal('files_changed', `${call.name} ${file}`, at, `${id}:file`, call.name);
  }

  private assistant(o: Rec, ref: string): void {
    const at = str(o.timestamp);
    const message = rec(o.message);
    this.meta.model = str(message?.model) ?? this.meta.model;
    // API 오류를 Claude Code가 어시스턴트 말처럼 써 둔 줄 (model "<synthetic>")
    if (message?.model === '<synthetic>' || o.isApiErrorMessage === true) {
      const text = TextShape.firstLine(TextShape.textOf(message?.content), LIMIT.signal);
      if (text) this.signal('api_error', text, at, ref);
      return;
    }
    const content = message?.content;
    const blocks = Array.isArray(content) ? content : [content];
    blocks.forEach((block, i) => {
      if (typeof block === 'string') {
        this.say('assistant', block, at, `${ref}:${i}`);
        return;
      }
      const b = rec(block);
      if (b?.type === 'text') this.say('assistant', String(b.text ?? ''), at, `${ref}:${i}`);
      else if ((b?.type === 'tool_use' || b?.type === 'server_tool_use') && str(b.id))
        this.pending.set(String(b.id), {
          name: str(b.name) ?? 'tool',
          target: TextShape.target(b.input),
          at,
        });
      // thinking · redacted_thinking은 대부분 서명만 있다: 버린다
    });
  }

  private system(o: Rec, ref: string): void {
    const at = str(o.timestamp);
    const subtype = str(o.subtype);
    if (subtype === 'compact_boundary') {
      const m = rec(o.compactMetadata);
      const trigger = str(m?.trigger) ?? '?';
      const tokens =
        typeof m?.preTokens === 'number'
          ? ` ${m.preTokens}→${String(m.postTokens ?? '?')} 토큰`
          : '';
      this.signal('compact', `compact (${trigger})${tokens}`, at, ref);
      return;
    }
    if (subtype === 'stop_hook_summary') {
      const errors = Array.isArray(o.hookErrors) ? o.hookErrors : [];
      if (o.preventedContinuation !== true && errors.length === 0) {
        this.counts.skipped++;
        return;
      }
      const why = str(o.stopReason) ?? (errors.length ? JSON.stringify(errors[0]) : '');
      this.signal(
        'hook_block',
        `Stop 훅이 막음${why ? `: ${TextShape.firstLine(why, 120)}` : ''}`,
        at,
        ref,
      );
      return;
    }
    this.counts.skipped++;
  }

  /** compact 요약의 앞 안내문 · 뒤 지시문을 떼고 요약만 */
  private static compactSummary(text: string): string {
    let body = text.trim();
    if (body.startsWith(COMPACT_HEAD)) {
      const at = body.indexOf('Summary:');
      body = at >= 0 && at < 1_000 ? body.slice(at + 'Summary:'.length) : body;
    }
    return body.replace(COMPACT_TAIL, '').trim();
  }
}
