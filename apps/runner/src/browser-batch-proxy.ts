import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { BatchReport, BrowserBatch } from './browser-batch';

type Message = {
  id?: string | number | null;
  method?: string;
  params?: { name?: unknown; arguments?: unknown };
  result?: { tools?: { name?: unknown }[]; content?: unknown[]; isError?: boolean };
  error?: unknown;
};

/**
 * AI CLI와 Playwright MCP 사이의 stdio 중계 (2026-12-10): 메시지는 그대로 넘기고 세 곳만 바꾼다.
 *   tools/list의 답 → 숨길 도구(BrowserBatch.HIDDEN)를 빼고 browser_batch를 더한다
 *   browser_batch 부르기 → 단계마다 Playwright MCP의 tools/call을 차례로 부르고 묶음의 답을 만든다
 *   숨긴 도구 부르기 → Playwright MCP에 보내지 않고 거절한다
 * 단계 부르기의 id는 문자열 접두어로 AI CLI의 id와 섞이지 않게 한다. 한 줄 = JSON-RPC 메시지 하나 (MCP stdio)
 */
export class BrowserBatchProxy {
  private static readonly OWN = 'moida-batch:';
  private next = 1;
  private readonly lists = new Set<string | number>();
  private readonly waiting = new Map<string, (reply: Message) => void>();

  constructor(
    /** AI CLI 쪽 */
    private readonly upIn: Readable,
    private readonly upOut: Writable,
    /** Playwright MCP 쪽 */
    private readonly downIn: Readable,
    private readonly downOut: Writable,
  ) {}

  start(): void {
    createInterface({ input: this.upIn }).on('line', (line) => this.fromUp(line));
    createInterface({ input: this.downIn }).on('line', (line) => this.fromDown(line));
  }

  private fromUp(line: string): void {
    const msg = BrowserBatchProxy.read(line);
    if (msg === null || !this.answerUp(msg)) this.send(this.downOut, line);
  }

  /** AI CLI의 메시지를 여기서 답했으면 true (Playwright MCP에 보내지 않는다) */
  private answerUp(msg: Message): boolean {
    if (msg.id == null) return false;
    if (msg.method === 'tools/list') this.lists.add(msg.id);
    if (msg.method !== 'tools/call') return false;
    const name = msg.params?.name;
    if (name === BrowserBatch.TOOL) {
      void this.runBatch(msg.id, msg.params?.arguments);
      return true;
    }
    if (typeof name !== 'string' || !BrowserBatch.HIDDEN.has(name)) return false;
    this.reply(
      msg.id,
      BrowserBatchProxy.refusal(
        `${name}는 쓸 수 없어요. ${BrowserBatch.TOOL}로 동작을 묶어 보내세요`,
      ),
    );
    return true;
  }

  private fromDown(line: string): void {
    const msg = BrowserBatchProxy.read(line);
    const isReply = msg !== null && msg.method === undefined && msg.id != null;
    if (isReply && typeof msg.id === 'string' && msg.id.startsWith(BrowserBatchProxy.OWN)) {
      this.waiting.get(msg.id)?.(msg);
      this.waiting.delete(msg.id);
    } else if (isReply && this.lists.delete(msg.id as string | number) && msg.result?.tools) {
      const tools = msg.result.tools.filter((t) => !BrowserBatch.HIDDEN.has(String(t.name)));
      const result = { ...msg.result, tools: [...tools, BrowserBatch.DEFINITION] };
      this.send(this.upOut, JSON.stringify({ ...msg, result }));
    } else this.send(this.upOut, line);
  }

  private async runBatch(id: string | number, input: unknown): Promise<void> {
    const batch = BrowserBatch.parse(input);
    if (typeof batch === 'string') {
      this.reply(id, BrowserBatchProxy.refusal(batch));
      return;
    }
    const report = new BatchReport();
    for (const [i, step] of batch.steps.entries()) {
      const reply = await this.call(step.tool, step.args);
      const content = reply.result?.content ?? [
        { type: 'text', text: `오류: ${JSON.stringify(reply.error ?? '답이 없어요')}` },
      ];
      if (reply.error !== undefined || reply.result?.isError === true) {
        report.fail(i, step, content, batch.steps.length);
        break;
      }
      report.done(i, step, content);
    }
    this.reply(id, report.toResult());
  }

  private call(name: string, args: Record<string, unknown>): Promise<Message> {
    const id = `${BrowserBatchProxy.OWN}${this.next++}`;
    return new Promise((done) => {
      this.waiting.set(id, done);
      this.send(
        this.downOut,
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      );
    });
  }

  private reply(id: string | number, result: unknown): void {
    this.send(this.upOut, JSON.stringify({ jsonrpc: '2.0', id, result }));
  }

  private static refusal(text: string): { content: unknown[]; isError: true } {
    return { content: [{ type: 'text', text }], isError: true };
  }

  private send(to: Writable, line: string): void {
    to.write(`${line}\n`);
  }

  private static read(line: string): Message | null {
    try {
      const msg = JSON.parse(line) as unknown;
      return typeof msg === 'object' && msg !== null && !Array.isArray(msg)
        ? (msg as Message)
        : null;
    } catch {
      return null;
    }
  }
}
