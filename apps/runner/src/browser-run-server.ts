import { appendFile, writeFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { BrowserRepl, type ReplPlace, type RunReply } from './browser-repl';
import { BrowserStop, BrowserStopProblem } from './browser-stop';

/** 일 하나의 자리: REPL이 붙을 곳과 멈춘 자리 · 기록을 쓸 파일 (BrowserRun.args가 넘긴다) */
export type RunPlace = ReplPlace & { stopFile: string; logFile: string };

type Rpc = {
  jsonrpc?: string;
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
};

// browser_run 도구의 MCP 서버 (2026-11-30, 브라우저 설계 1번 B단계). AI CLI가 표준 입출력으로 띄운다 (사이트 일의 code 모드).
// 도구는 하나: browser_run { code, timeout_s? }. 코드는 이 서버가 띄운 실행 칸(BrowserRepl)에서 돌고 답만 돌려준다.
// 이 서버는 러너의 코드라 믿는다: AI가 바꿀 수 있는 것은 code 글뿐이다. stop()으로 멈춘 자리는 여기서 모양을 확인해
// browser-stop.json으로 쓰고(BrowseStage가 읽는다), 그 뒤의 호출은 돌리지 않는다. 호출마다 코드 앞부분 · 결과 · 걸린 시간을
// 기록 파일에 한 줄씩 남긴다 (BrowseStage가 일이 끝날 때 진행 기록으로 올린다).
export class BrowserRunServer {
  static readonly TOOL = 'browser_run';
  private static readonly CODE_LOG_MAX = 2_000;
  private stopped = false;

  constructor(
    private readonly place: RunPlace,
    private readonly repl = new BrowserRepl(place),
  ) {}

  /** 도구 목록 (tools/list) */
  static tools(): object[] {
    return [
      {
        name: BrowserRunServer.TOOL,
        description:
          '이 사이트 일의 탭에서 Playwright 코드(async 함수 본문)를 한 번에 돌리고 답만 돌려준다. 여러 동작을 한 코드로 묶는다. ' +
          '쓸 수 있는 것: page(지금 탭) · state(호출 사이에 남는 칸) · open(주소) · use(번호) · tabs() · nextTab(() => 새 탭을 여는 동작) · ' +
          'read(선택자?) 보이는 글자 · aria(선택자?) 그 부분의 접근성 요약 · shot(이름?) 화면 저장 · wait(ms) · console.log · ' +
          'stop({ button: { role, name, nth }, note, check? }) 마지막 버튼 앞에서 멈추기(누르지 않는다) · ' +
          'upload({ field: { role, name, nth }, files: [결과물 id], note }) 파일 칸 앞에서 멈추기(승인 뒤 러너가 그 칸에 넣고 이 일이 이어서 온다) · ' +
          'help({ reason, ask? }) 같이 하기: 막혔거나 사람이 골라야 할 때 멈추기(관리자가 이 탭 화면에서 돕고 이어서 하기를 누르면 같은 탭에서 이어서 온다). ' +
          'return 값이 답이 된다(8KB까지). 허용 출처 밖 요청은 막힌다. page.evaluate · route · context · require 같은 이름은 쓰지 않는다.',
        inputSchema: {
          type: 'object',
          properties: {
            code: { type: 'string', description: 'async 함수 본문 (return으로 답)' },
            timeout_s: { type: 'number', description: '시간 한도 초 (기본 60, 최대 120)' },
          },
          required: ['code'],
        },
      },
    ];
  }

  /** 도구 한 번 (tools/call의 arguments) */
  async call(args: Record<string, unknown>): Promise<RunReply> {
    if (this.stopped) return { ok: false, error: '이미 멈췄어요. 결과를 적고 일을 끝내요' };
    const code = typeof args.code === 'string' ? args.code : '';
    const seconds = typeof args.timeout_s === 'number' ? args.timeout_s : 60;
    const started = Date.now();
    let reply = await this.repl.run(code, seconds * 1000);
    if (reply.stop) reply = await this.keepStop(reply);
    await this.log(code, reply, Date.now() - started);
    return reply;
  }

  async close(): Promise<void> {
    await this.repl.close();
  }

  /** 표준 입출력으로 MCP를 받는다 (줄마다 JSON-RPC 하나) */
  serve(input: NodeJS.ReadableStream, output: NodeJS.WritableStream): Promise<void> {
    const lines = createInterface({ input });
    const send = (message: object) => output.write(`${JSON.stringify(message)}\n`);
    lines.on('line', (line) => {
      let rpc: Rpc;
      try {
        rpc = JSON.parse(line) as Rpc;
      } catch {
        return;
      }
      void this.answer(rpc).then((result) => {
        if (rpc.id === undefined) return;
        if (result === undefined)
          send({
            jsonrpc: '2.0',
            id: rpc.id,
            error: { code: -32601, message: '모르는 메서드예요' },
          });
        else send({ jsonrpc: '2.0', id: rpc.id, result });
      });
    });
    return new Promise((done) => lines.once('close', done));
  }

  private async answer(rpc: Rpc): Promise<object | undefined> {
    switch (rpc.method) {
      case 'initialize':
        return {
          protocolVersion: String(rpc.params?.protocolVersion ?? '2025-06-18'),
          capabilities: { tools: {} },
          serverInfo: { name: 'moida-browser-run', version: '1.0.0' },
        };
      case 'ping':
        return {};
      case 'tools/list':
        return { tools: BrowserRunServer.tools() };
      case 'tools/call': {
        if (rpc.params?.name !== BrowserRunServer.TOOL) return undefined;
        const reply = await this.call((rpc.params?.arguments ?? {}) as Record<string, unknown>);
        return { content: [{ type: 'text', text: JSON.stringify(reply) }], isError: !reply.ok };
      }
      default:
        return rpc.method?.startsWith('notifications/') ? {} : undefined;
    }
  }

  /** stop()의 자리를 확인해 browser-stop.json으로 쓴다. 모양이 틀리면 쓰지 않고 실패로 돌려준다 */
  private async keepStop(reply: RunReply): Promise<RunReply> {
    try {
      BrowserStop.of(reply.stop);
    } catch (error) {
      if (!(error instanceof BrowserStopProblem)) throw error;
      const { stop: _s, ...rest } = reply;
      return { ...rest, ok: false, error: `멈춘 자리의 모양이 틀렸어요: ${error.message}` };
    }
    await writeFile(this.place.stopFile, JSON.stringify(reply.stop));
    this.stopped = true;
    return reply;
  }

  private async log(code: string, reply: RunReply, ms: number): Promise<void> {
    const line = {
      ms,
      ok: reply.ok,
      code: code.slice(0, BrowserRunServer.CODE_LOG_MAX),
      url: reply.url ?? '',
      ...(reply.error ? { error: reply.error } : {}),
      ...(reply.stop ? { stop: true } : {}),
    };
    await appendFile(this.place.logFile, `${JSON.stringify(line)}\n`).catch(() => undefined);
  }

  /** 명령줄: --gate <주소> --playwright <폴더> --steps <폴더> --stop <파일> --log <파일> */
  static placeOf(argv: readonly string[]): RunPlace {
    const value = (name: string) => {
      const at = argv.indexOf(`--${name}`);
      const found = at >= 0 ? argv[at + 1] : undefined;
      if (!found) throw new Error(`--${name}이 없어요`);
      return found;
    };
    return {
      gate: value('gate'),
      playwright: value('playwright'),
      steps: value('steps'),
      stopFile: value('stop'),
      logFile: value('log'),
    };
  }
}

if (require.main === module) {
  const server = new BrowserRunServer(BrowserRunServer.placeOf(process.argv.slice(2)));
  void server.serve(process.stdin, process.stdout).then(() => server.close());
}
