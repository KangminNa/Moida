import type { AiStream } from './ai-tool';
import { type ConnectorCall, ConnectorCalls } from './connector-calls';
import { Json } from './json';
import { LoopWatch } from './loop-watch';
import { type PlanWindow, RunEvent } from './progress';
import { RunUsage, UsageMeter } from './run-usage';
import { ToolErrorText } from './tool-error-text';

// codex exec --json의 줄을 실행 기록으로 바꾼다. 한 줄 = 사건 하나 (Codex 0.164.0으로 확인한 모양).
//   item.started  mcp_tool_call     →  read · write. 허락하지 않은 서버면 격리가 깨진 것
//                 command_execution →  셸은 꺼 두었으니 보이면 격리가 깨진 것. 코드 러너 칸의 일(코드)만 write
//   item.completed agent_message    →  마지막 답으로 기억한다
//                  mcp_tool_call    →  실패했으면 error
//                  file_change      →  write (작업 폴더 안)
//                  error            →  error (경고)
//   turn.completed                   →  마지막 답과 토큰
//   turn.failed · error              →  실패 이유
// 도중에 말을 받는 실행(CodexTalk)의 줄도 같은 모양이고 읽은 말(user_message)이 더 온다. 답이 여럿이면 이어 붙인다.
//
// 토큰: Codex는 턴이 끝날 때 한 번 알린다. input에 캐시 읽기가 들어 있어 빼고 output을 더한다 (Claude와 같은 셈).
// 도중에 끈 실행(취소 등)은 토큰을 알 수 없다. 구독 사용률은 exec가 알려 주지 않아 아직 읽지 않는다.
export class CodexStream implements AiStream {
  /** 늘 허락하는 MCP 서버. 브라우저 작업에서만 playwright를 더한다 (BrowserMcp) */
  static readonly SERVER = 'moida';
  /** 커넥터(x-<이름>)를 부른 수 · 실패 */
  private readonly calls = new ConnectorCalls();
  /** 같은 동작을 되풀이하는지 (끝난 항목의 부름 · 결과로 본다) */
  private readonly loops = new LoopWatch();
  private static readonly READ_TOOLS: ReadonlySet<string> = new Set([
    'app_rows',
    'basket_get',
    'browser_snapshot',
    'browser_navigate',
    'browser_take_screenshot',
    'browser_tabs',
  ]);
  /** 도구 입력에서 대상으로 보여 줄 칸. 내용은 남기지 않는다 */
  private static readonly TARGETS = ['query', 'row_id', 'title', 'url'];

  private lastText = '';
  private resultText: string | null = null;
  private failureText: string | null = null;
  private lastError: string | null = null;
  private breachText: string | null = null;
  private thread: string | null = null;
  private modelName: string | null = null;
  private again = false;
  private readItems: string[] = [];
  private answered = false;

  constructor(
    /** 이 실행에서 허락한 MCP 서버. 그 밖의 서버의 도구를 부르면 격리가 깨진 것 */
    private readonly servers: readonly string[] = [CodexStream.SERVER],
    /** 셸을 연 일인가 (코드 러너 칸의 코드 작업) */
    private readonly shellAllowed = false,
  ) {}

  get finalText(): string {
    return this.resultText ?? this.lastText;
  }

  /** 턴이 실패했거나, 결과 없이 오류가 났다면 그 이유 */
  get failure(): string | null {
    return this.failureText ?? (this.resultText === null ? this.lastError : null);
  }

  get breach(): string | null {
    return this.breachText;
  }

  get stuck(): string | null {
    return this.loops.stuck;
  }

  /** 도중에 말을 받는 실행만 안다. codex exec --json은 모델을 알리지 않는다 (0.164.0) */
  get model(): string | null {
    return this.modelName;
  }

  takeRead(): readonly string[] {
    return this.readItems.splice(0);
  }

  takeAnswered(): boolean {
    const { answered } = this;
    this.answered = false;
    return answered;
  }

  takePlanUsage(): readonly PlanWindow[] {
    return [];
  }

  /** thread.started의 thread_id */
  get sessionId(): string | null {
    return this.thread;
  }

  /** 앞 세션을 이어받았는가 (CodexTalk이 적는다. 이어받지 못해 새로 시작했으면 false) */
  get resumed(): boolean {
    return this.again;
  }

  /** 한 줄을 읽는다 */
  read(line: string): readonly RunEvent[] {
    const event = Json.parse(line);
    if (event === null) return [];
    switch (event.text('type')) {
      case 'thread.started':
        this.thread = event.optionalText('thread_id') ?? this.thread;
        this.modelName = event.optionalText('model') ?? this.modelName;
        this.again = event.flag('resumed');
        return [];
      case 'item.started':
        return this.started(event.child('item'));
      case 'item.completed':
        return this.completed(event.child('item'));
      case 'turn.completed':
        return this.turnCompleted(event.child('usage'));
      case 'turn.failed':
        return this.fail(event.child('error').text('message'));
      case 'error':
        this.lastError = event.text('message') || this.lastError;
        return this.lastError ? [new RunEvent(RunEvent.ERROR, this.lastError, 0)] : [];
      default:
        return [];
    }
  }

  finish(): readonly RunEvent[] {
    return [];
  }

  private started(item: Json): readonly RunEvent[] {
    switch (item.text('type')) {
      case 'mcp_tool_call':
        return this.toolCall(item);
      case 'command_execution':
        return this.shellAllowed
          ? [new RunEvent(RunEvent.WRITE, `셸 ${item.text('command')}`.trim(), 0)]
          : this.shellOpened(item);
      default:
        return [];
    }
  }

  private completed(item: Json): readonly RunEvent[] {
    switch (item.text('type')) {
      case 'user_message':
        this.readItems.push(item.text('client_id'));
        return [];
      case 'agent_message':
        this.lastText = item.text('text') || this.lastText;
        return [];
      case 'mcp_tool_call':
        this.loops.done(
          item.text('tool'),
          item.field('arguments'),
          item.field('result'),
          CodexStream.failed(item),
        );
        return this.toolFailed(item);
      case 'command_execution':
        this.loops.done(
          '셸',
          item.text('command'),
          [item.field('aggregated_output'), item.field('exit_code')],
          (item.optionalNumber('exit_code') ?? 0) !== 0,
        );
        return this.shellAllowed ? CodexStream.shellFailed(item) : this.shellOpened(item);
      case 'file_change': {
        const paths = item
          .list('changes')
          .map((change) => change.text('path'))
          .filter(Boolean);
        return [new RunEvent(RunEvent.WRITE, `파일 ${paths.join(', ')}`.trim(), 0, paths)];
      }
      case 'error':
        return [new RunEvent(RunEvent.ERROR, item.text('message'), 0)];
      default:
        return [];
    }
  }

  private toolCall(item: Json): readonly RunEvent[] {
    const server = item.text('server');
    if (!this.servers.includes(server)) {
      this.breachText ??= `허락하지 않은 MCP 서버: ${server || '(이름 없음)'}`;
      return [];
    }
    this.calls.called(server, item.text('id'));
    const tool = item.text('tool');
    const kind = CodexStream.READ_TOOLS.has(tool) ? RunEvent.READ : RunEvent.WRITE;
    return [new RunEvent(kind, CodexStream.describe(tool, item.child('arguments')), 0)];
  }

  private static failed(item: Json): boolean {
    return item.text('status') === 'failed' || item.child('error').text('message') !== '';
  }

  private toolFailed(item: Json): readonly RunEvent[] {
    if (!CodexStream.failed(item)) return [];
    const why = item.child('error').text('message') || '도구가 실패했어요';
    this.calls.failed(item.text('server'), why);
    return [
      new RunEvent(RunEvent.ERROR, `${item.text('tool')}: ${ToolErrorText.readable(why)}`, 0),
    ];
  }

  get connectorCalls(): readonly ConnectorCall[] {
    return this.calls.lines;
  }

  /** 셸을 연 일에서 실패한 명령만 기록한다 (시작은 started에서 적었다) */
  private static shellFailed(item: Json): readonly RunEvent[] {
    const code = item.optionalNumber('exit_code');
    if (code === null || code === 0) return [];
    return [new RunEvent(RunEvent.ERROR, `셸 ${item.text('command')}: 코드 ${code}`, 0)];
  }

  /** 셸은 꺼 두었다 (CodexCli). 셸 명령이 보이면 설정이 먹지 않은 것이라 끈다 */
  private shellOpened(item: Json): readonly RunEvent[] {
    this.breachText ??= `셸이 열려 있어요: ${item.text('command') || '(명령)'}`;
    return [];
  }

  /** 쪼갠 사용량 (2026-12-01). Codex는 비용을 알리지 않는다: 서버가 가격표로 계산한다 */
  private readonly meter = new UsageMeter();

  get usage(): RunUsage {
    this.meter.model = this.model;
    return this.meter.usage;
  }

  private turnCompleted(usage: Json): readonly RunEvent[] {
    const input = usage.number('input_tokens');
    const cached = Math.min(usage.number('cached_input_tokens'), input);
    const output = usage.number('output_tokens');
    this.meter.add(new RunUsage(input - cached, output, cached, 0, null, null));
    const tokens = Math.max(0, Math.trunc(input - cached + usage.number('output_tokens')));
    const answer = this.lastText;
    this.lastText = '';
    this.answered = true;
    this.resultText = this.resultText === null ? answer : `${this.resultText}\n\n${answer}`;
    return [new RunEvent(RunEvent.RESULT, answer, tokens)];
  }

  private fail(message: string): readonly RunEvent[] {
    this.answered = true;
    this.failureText = message || 'Codex가 실패로 끝났어요';
    return [new RunEvent(RunEvent.ERROR, this.failureText, 0)];
  }

  private static describe(tool: string, args: Json): string {
    const target = CodexStream.TARGETS.map((key) => args.text(key)).find((value) => value);
    return target ? `${tool} ${target}` : tool;
  }
}
