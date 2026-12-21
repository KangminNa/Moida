import type { Line } from './line';
import { type PendingCall, Reader, type Rec, rec, str } from './reader';
import { LIMIT, TextShape } from './text-shape';

// Codex 세션 파일 (~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl)의 줄을 정리본으로 바꾼다.
// 한 줄은 { timestamp, ordinal?, type, payload } (openai/codex의 codex-rs/history RolloutLine).
// 같은 대화가 event_msg(화면용)와 response_item(모델용) 두 곳에 들어온다: event_msg를 기준으로 삼고,
// 한 회차에서 event_msg에 그 역할의 말이 없을 때만 response_item의 말을 쓴다 (codeg와 같은 판단).

const IGNORED = new Set([
  'token_usage_record',
  'dynamic_tools_updated',
  'inter_agent_communication',
  'inter_agent_communication_metadata',
]);

const IGNORED_EVENTS = new Set([
  'token_count',
  'agent_reasoning',
  'agent_reasoning_raw_content',
  'agent_reasoning_section_break',
  'thread_settings_applied',
  'thread_goal_updated',
  'exec_command_begin',
  'exec_command_end',
  'patch_apply_begin',
  'patch_apply_end',
  'mcp_tool_call_begin',
  'mcp_tool_call_end',
  'web_search_begin',
  'web_search_end',
]);

const IGNORED_ITEMS = new Set([
  'reasoning',
  'compaction',
  'context_compaction',
  'compaction_trigger',
  'configuration_update',
  'additional_tools',
  'tool_search_call',
  'tool_search_output',
  'image_generation_call',
  'agent_message',
  'other',
]);

/** 회차 안에 모아 둔 줄. 회차가 끝나면 겹치는 말을 빼고 내보낸다 */
interface Held {
  line: Line;
  /** response_item의 말이면 그 역할 (event_msg와 겹칠 수 있다) */
  itemRole: 'user' | 'assistant' | null;
}

export class CodexReader extends Reader {
  private held: Held[] = [];
  private readonly eventRoles = new Set<string>();
  /** 지금 만드는 줄이 response_item의 말이면 그 역할 */
  private itemRole: 'user' | 'assistant' | null = null;
  /** fork한 세션은 부모의 기록을 앞에 복사해 둔다. 이 ordinal 앞은 부모 것이라 건너뛴다 */
  private forkCut: number | null = null;

  protected handle(o: Rec): void {
    const type = str(o.type) ?? '?';
    const p = rec(o.payload) ?? {};
    const at = str(o.timestamp);
    this.touch(at);
    const ordinal = typeof o.ordinal === 'number' ? o.ordinal : null;
    if (this.forkCut !== null && ordinal !== null && ordinal < this.forkCut) {
      this.counts.skipped++;
      return;
    }
    const ref = ordinal !== null ? `o${ordinal}` : `n${this.counts.records}`;
    if (type === 'session_meta') {
      this.sessionMeta(p);
      return;
    }
    if (type === 'turn_context') {
      this.meta.cwd = str(p.cwd) ?? this.meta.cwd;
      this.meta.model = str(p.model) ?? this.meta.model;
      return;
    }
    if (type === 'event_msg') {
      this.event(p, at, ref);
      return;
    }
    if (type === 'response_item') {
      this.item(p, at, ref);
      return;
    }
    if (type === 'compacted') {
      const text = str(p.message);
      if (text) this.emit('summary', text, LIMIT.summary, at, ref);
      return;
    }
    if (IGNORED.has(type)) this.counts.skipped++;
    else this.unknown(type);
  }

  protected override carry(): unknown {
    return { held: this.held, eventRoles: [...this.eventRoles], forkCut: this.forkCut };
  }

  protected override restore(carry: unknown): void {
    const c = rec(carry);
    if (!c) return;
    this.held = Array.isArray(c.held) ? (c.held as Held[]) : [];
    for (const role of Array.isArray(c.eventRoles) ? c.eventRoles : [])
      this.eventRoles.add(String(role));
    this.forkCut = typeof c.forkCut === 'number' ? c.forkCut : null;
  }

  /** 회차가 끝날 때까지 모은다 */
  protected override deliver(line: Line): void {
    this.held.push({ line, itemRole: this.itemRole });
  }

  /** 회차 끝: event_msg에 같은 역할의 말이 있었으면 response_item의 말은 뺀다 */
  protected override flush(): void {
    for (const { line, itemRole } of this.held)
      if (!itemRole || !this.eventRoles.has(itemRole)) this.push(line);
    this.held = [];
    this.eventRoles.clear();
  }

  private sessionMeta(p: Rec): void {
    // 첫 session_meta만 (하위 에이전트 파일에는 부모의 머리도 들어 있다)
    if (this.meta.sourceId) return;
    this.meta.sourceId = str(p.id);
    this.meta.cwd = str(p.cwd) ?? this.meta.cwd;
    this.meta.cliVersion = str(p.cli_version);
    this.meta.branch = str(rec(p.git)?.branch);
    const forked = str(p.forked_from_id);
    const spawn = rec(rec(rec(p.source)?.subagent)?.thread_spawn);
    const parent = str(spawn?.parent_thread_id);
    if (forked) {
      this.meta.parent = { sourceId: forked, kind: 'fork' };
      const cut = p.forked_from_ordinal_exclusive;
      this.forkCut = typeof cut === 'number' ? cut : null;
    } else if (parent) this.meta.parent = { sourceId: parent, kind: 'subagent' };
  }

  private event(p: Rec, at: string | null, ref: string): void {
    const kind = str(p.type) ?? '?';
    if (kind === 'task_started' || kind === 'task_complete') {
      this.flush();
      return;
    }
    if (kind === 'user_message' || kind === 'agent_message') {
      const role = kind === 'user_message' ? 'user' : 'assistant';
      this.eventRoles.add(role);
      this.speak(role, String(p.message ?? ''), at, ref);
      return;
    }
    if (kind === 'turn_aborted') {
      this.signal('interrupted', '회차가 멈춤', at, ref);
      this.flush();
      return;
    }
    if (kind === 'context_compacted') {
      this.signal('compact', 'compact', at, ref);
      return;
    }
    if (IGNORED_EVENTS.has(kind)) this.counts.skipped++;
    else this.unknown(`event_msg.${kind}`);
  }

  private item(p: Rec, at: string | null, ref: string): void {
    const kind = str(p.type) ?? '?';
    if (kind === 'message') {
      const role = str(p.role);
      if (role !== 'user' && role !== 'assistant') {
        this.counts.skipped++; // developer · system: 지시문
        return;
      }
      this.itemRole = role;
      this.speak(role, TextShape.textOf(p.content), at, `${ref}:item`);
      this.itemRole = null;
      return;
    }
    if (kind === 'function_call' || kind === 'custom_tool_call') {
      const input = kind === 'function_call' ? CodexReader.json(p.arguments) : p.input;
      const name = str(p.name) ?? 'tool';
      const files = name === 'apply_patch' ? CodexReader.patchFiles(input) : [];
      this.call(p, name, files.length > 0 ? files.join(' ') : TextShape.target(input), at);
      return;
    }
    if (kind === 'local_shell_call') {
      this.call(p, 'shell', TextShape.target(rec(p.action)), at);
      return;
    }
    if (kind === 'web_search_call') {
      const query = TextShape.target(rec(p.action));
      this.emit('tool', `web_search ${query}`.trim(), Infinity, at, ref, { tool: 'web_search' });
      return;
    }
    if (kind.endsWith('_output')) {
      this.output(p, at);
      return;
    }
    if (IGNORED_ITEMS.has(kind)) this.counts.skipped++;
    else this.unknown(`response_item.${kind}`);
  }

  /** 사람 말이 Codex가 넣은 지시문 · 환경 메시지면 버린다 */
  private speak(role: 'user' | 'assistant', raw: string, at: string | null, ref: string): void {
    if (role === 'user' && TextShape.isCodexInjected(raw)) this.counts.skipped++;
    else this.say(role, raw, at, ref);
  }

  private call(p: Rec, name: string, target: string, at: string | null): void {
    const id = str(p.call_id) ?? str(p.id) ?? `n${this.counts.records}`;
    this.pending.set(id, { name, target, at });
  }

  /** 도구 결과. 글 · {content, success} · 셸의 JSON 글({output, metadata.exit_code}) 모두 받는다 */
  private output(p: Rec, at: string | null): void {
    const id = str(p.call_id) ?? `n${this.counts.records}`;
    const call: PendingCall = this.pending.get(id) ?? { name: 'tool', target: '', at };
    this.pending.delete(id);
    const raw = p.output;
    const parsed = typeof raw === 'string' ? rec(CodexReader.json(raw)) : rec(raw);
    let text = typeof raw === 'string' ? raw : TextShape.textOf(raw);
    let failed = false;
    if (parsed) {
      text = str(parsed.output) ?? TextShape.textOf(parsed.content);
      const code = rec(parsed.metadata)?.exit_code;
      failed = parsed.success === false || (typeof code === 'number' && code !== 0);
    }
    this.toolLine(id, call, text, at);
    if (failed) {
      const head = TextShape.firstLine(text, 120);
      const what = `${call.name} 실패${head ? `: ${head}` : ''}`;
      this.signal('tool_error', what, at, `${id}:error`, call.name);
    } else if (call.name === 'apply_patch' && call.target && !call.target.startsWith('***'))
      call.target.split(' ').forEach((file, i) => {
        this.signal('files_changed', `apply_patch ${file}`, at, `${id}:file:${i}`, call.name);
      });
  }

  /** apply_patch 입력의 파일 (`*** Update File: <경로>` · Add · Delete), 차례대로 한 번씩 */
  static patchFiles(input: unknown): string[] {
    const text = typeof input === 'string' ? input : (str(rec(input)?.input) ?? '');
    const files: string[] = [];
    for (const m of text.matchAll(/^\*\*\* (?:Update|Add|Delete) File: (\S+)\s*$/gm))
      if (m[1] && !files.includes(m[1])) files.push(m[1]);
    return files.slice(0, 20);
  }

  private static json(text: unknown): unknown {
    if (typeof text !== 'string') return text;
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
}
