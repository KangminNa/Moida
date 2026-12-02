import type { AiStream } from './ai-tool';
import { type ConnectorCall, ConnectorCalls } from './connector-calls';
import { Json } from './json';
import { LoopWatch } from './loop-watch';
import { type PlanWindow, RunEvent } from './progress';
import { RunTranscript } from './run-transcript';
import { RunUsage, UsageMeter } from './run-usage';

// gemini -p --output-format stream-json의 줄을 실행 기록으로 바꾼다 (2026-11-28, @google/gemini-cli 0.71.1 묶음 코드로 확인한 모양).
//   init         session_id · model
//   message      role assistant · content(delta: true면 이어 붙는 조각) → 마지막 답
//   tool_use     tool_name · tool_id · parameters → read · write. MCP 도구 이름은 mcp_<서버>_<도구>:
//                허락하지 않은 서버면 격리가 깨진 것. 꺼 둔 도구(셸 · web_fetch)가 보여도 깨진 것
//   tool_result  tool_id · status(success · error) · output · error.message → 실패면 error
//   error        severity · message → error (경고)
//   result       status(success · error) · error.message · stats(input_tokens · output_tokens · cached) → 토큰 · 실패 이유
// 구독 사용률은 알려 주지 않는다 (API 키로 돈다). CLI 세션은 재개하지 않고 id만 기록에 남긴다.
export class GeminiStream implements AiStream {
  /** 늘 허락하는 MCP 서버 (CodexStream.SERVER와 같은 이름) */
  static readonly SERVER = 'moida';
  /** MCP 도구 이름의 앞 (Gemini CLI가 붙인다) */
  private static readonly MCP_PREFIX = 'mcp_';
  /** 셸: 칸의 일(코드 · 만들기)에서만 연다 */
  static readonly SHELL = 'run_shell_command';
  /** 꺼 두는 내장 도구: 주소 읽기는 서버의 read_url로 (내부망 막기 · 유출 막기를 지나게) */
  static readonly OFF = ['web_fetch'] as const;
  /** 내장 검색: 서버의 web_search가 있으면 끈다 (Moida 2 찾기) */
  static readonly SEARCH = 'google_web_search';
  private static readonly READ_TOOLS: ReadonlySet<string> = new Set([
    'read_file',
    'read_many_files',
    'list_directory',
    'glob',
    'grep_search',
    'google_web_search',
  ]);
  /** 도구 입력에서 대상으로 보여 줄 칸. 내용은 남기지 않는다 */
  private static readonly TARGETS = [
    'query',
    'post_id',
    'session_id',
    'wiki_id',
    'node_id',
    'title',
    'url',
    'file_path',
    'path',
    'pattern',
  ];

  private readonly calls = new ConnectorCalls();
  private readonly loops = new LoopWatch();
  /** 부른 도구 id → 서버 (결과가 실패면 그 커넥터에 적는다) */
  private readonly servers = new Map<string, string>();
  private current = '';
  private lastText = '';
  private resultText: string | null = null;
  private failureText: string | null = null;
  private lastError: string | null = null;
  private breachText: string | null = null;
  private session: string | null = null;
  private modelName: string | null = null;
  readonly transcript = new RunTranscript();

  constructor(
    /** 이 실행에서 허락한 MCP 서버 */
    private readonly allowed: readonly string[] = [GeminiStream.SERVER],
    /** 셸을 연 일인가 (코드 러너 칸의 코드 · 만들기 작업) */
    private readonly shellAllowed = false,
  ) {}

  get finalText(): string {
    return this.resultText ?? (this.current || this.lastText);
  }

  get failure(): string | null {
    return this.failureText ?? (this.resultText === null ? this.lastError : null);
  }

  get breach(): string | null {
    return this.breachText;
  }

  get stuck(): string | null {
    return this.loops.stuck;
  }

  get model(): string | null {
    return this.modelName;
  }

  get sessionId(): string | null {
    return this.session;
  }

  get connectorCalls(): readonly ConnectorCall[] {
    return this.calls.lines;
  }

  takePlanUsage(): readonly PlanWindow[] {
    return [];
  }

  read(line: string): readonly RunEvent[] {
    const events = this.parse(line);
    this.transcript.did(events);
    return events;
  }

  finish(): readonly RunEvent[] {
    this.close();
    return [];
  }

  private parse(line: string): readonly RunEvent[] {
    const event = Json.parse(line);
    if (event === null) return [];
    switch (event.text('type')) {
      case 'init':
        this.session = event.optionalText('session_id') ?? this.session;
        this.modelName = event.optionalText('model') ?? this.modelName;
        return [];
      case 'message':
        if (event.text('role') === 'assistant') this.say(event);
        return [];
      case 'tool_use':
        this.close();
        return this.toolUse(event);
      case 'tool_result':
        return this.toolResult(event);
      case 'error':
        this.lastError = event.text('message') || this.lastError;
        return this.lastError ? [new RunEvent(RunEvent.ERROR, this.lastError, 0)] : [];
      case 'result':
        return this.result(event);
      default:
        return [];
    }
  }

  /** 답 조각을 이어 붙인다 (delta가 아니면 새 답) */
  private say(event: Json): void {
    const text = event.text('content');
    this.current = event.flag('delta') ? this.current + text : text;
  }

  /** 지금까지의 답을 마지막 답으로 닫는다 (도구를 부르기 전 · 끝) */
  private close(): void {
    if (this.current === '') return;
    this.lastText = this.current;
    this.transcript.said(this.current);
    this.current = '';
  }

  private toolUse(event: Json): readonly RunEvent[] {
    const name = event.text('tool_name');
    const id = event.text('tool_id');
    const args = event.child('parameters');
    this.loops.called(id, name, event.field('parameters'));
    if (name.startsWith(GeminiStream.MCP_PREFIX)) {
      const rest = name.slice(GeminiStream.MCP_PREFIX.length);
      const server = this.allowed.find((s) => rest.startsWith(`${s}_`));
      if (!server) {
        this.breachText ??= `허락하지 않은 MCP 도구: ${name}`;
        return [];
      }
      this.calls.called(server, id);
      this.servers.set(id, server);
      const tool = rest.slice(server.length + 1);
      return [new RunEvent(RunEvent.WRITE, GeminiStream.describe(tool, args), 0)];
    }
    if (name === GeminiStream.SHELL) {
      if (!this.shellAllowed) {
        this.breachText ??= `셸이 열려 있어요: ${args.text('command') || '(명령)'}`;
        return [];
      }
      return [new RunEvent(RunEvent.WRITE, `셸 ${args.text('command')}`.trim(), 0)];
    }
    if ((GeminiStream.OFF as readonly string[]).includes(name)) {
      this.breachText ??= `꺼 둔 도구가 열려 있어요: ${name}`;
      return [];
    }
    const kind = GeminiStream.READ_TOOLS.has(name) ? RunEvent.READ : RunEvent.WRITE;
    return [new RunEvent(kind, GeminiStream.describe(name, args), 0)];
  }

  private toolResult(event: Json): readonly RunEvent[] {
    const id = event.text('tool_id');
    const failed = event.text('status') === 'error';
    this.loops.answered(id, [event.field('output'), event.field('error')], failed);
    if (!failed) return [];
    const why = event.child('error').text('message') || '도구가 실패했어요';
    const server = this.servers.get(id);
    if (server) this.calls.failed(server, why);
    return [new RunEvent(RunEvent.ERROR, why, 0)];
  }

  /** 쪼갠 사용량 (2026-12-01). Gemini CLI는 비용을 알리지 않는다: 서버가 가격표로 계산한다 */
  private readonly meter = new UsageMeter();

  get usage(): RunUsage {
    this.meter.model = this.model;
    return this.meter.usage;
  }

  private result(event: Json): readonly RunEvent[] {
    this.close();
    const stats = event.child('stats');
    const input = stats.number('input_tokens');
    const cached = Math.min(stats.number('cached'), input);
    this.meter.add(
      new RunUsage(input - cached, stats.number('output_tokens'), cached, 0, null, null),
    );
    const tokens = Math.max(0, Math.trunc(input - cached + stats.number('output_tokens')));
    if (event.text('status') === 'error') {
      this.failureText = event.child('error').text('message') || 'Gemini CLI가 실패로 끝났어요';
      return [new RunEvent(RunEvent.ERROR, this.failureText, tokens)];
    }
    this.resultText = this.lastText;
    return [new RunEvent(RunEvent.RESULT, this.resultText, tokens)];
  }

  private static describe(tool: string, args: Json): string {
    const target = GeminiStream.TARGETS.map((key) => args.text(key)).find((value) => value);
    return target ? `${tool} ${target}` : tool;
  }
}
