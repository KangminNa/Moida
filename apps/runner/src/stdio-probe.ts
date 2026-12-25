import { execFile, spawn } from 'node:child_process';
import type { LocalMcp } from './local-mcp';
import { McpProbe, type ProbedTool, ProbeFailed } from './mcp-probe';
import { Clip } from './progress';

/**
 * 로컬(npm) 커넥터의 연결 확인 (검색 S8 (a), 2026-12-05): 일과 같은 실행기로 띄워 stdin · stdout의 줄 JSON-RPC로
 * initialize → initialized → tools/list를 보낸다. 처음 확인(integrity 없음)이면 npm 레지스트리의 integrity를 받아 함께 알린다.
 * 받기 · 설치가 길 수 있어 한도는 원격보다 길다 (90초). 끝나면 프로세스를 끈다. 오류 글에 환경 변수 값은 싣지 않는다
 */
export class StdioProbe {
  static readonly TIMEOUT_MS = 90_000;
  private static readonly OUT_MAX = 2 * 1024 * 1024;

  /** npm view <패키지> dist.integrity (처음 확인 때만) */
  static integrityOf(pkg: string, signal: AbortSignal): Promise<string> {
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    return new Promise((resolve, reject) => {
      execFile(
        npm,
        ['view', pkg, 'dist.integrity'],
        { signal, timeout: 60_000, shell: process.platform === 'win32' },
        (error, out) => {
          const integrity = String(out ?? '').trim();
          if (error || !/^sha(256|384|512)-/.test(integrity))
            reject(new ProbeFailed(`npm에서 ${pkg}를 찾지 못했어요`));
          else resolve(integrity);
        },
      );
    });
  }

  async tools(
    local: Pick<LocalMcp, 'command' | 'argv' | 'env'>,
    signal: AbortSignal,
  ): Promise<readonly ProbedTool[]> {
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(StdioProbe.TIMEOUT_MS)]);
    const child = spawn(local.command, local.argv, {
      env: { ...process.env, ...local.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let buffer = '';
    let size = 0;
    let stderr = '';
    const waiting = new Map<number, (message: object) => void>();
    const ended = new Promise<never>((_, reject) => {
      const stop = (why: string) => reject(new ProbeFailed(why));
      child.on('error', () => stop('띄우지 못했어요 (node · npx를 확인해요)'));
      child.on('exit', () =>
        stop(
          /integrity/.test(stderr) ? 'integrity가 처음 확인한 값과 달라요' : '확인 전에 끝났어요',
        ),
      );
      deadline.addEventListener('abort', () => stop('90초 안에 답이 없어요'), { once: true });
    });
    ended.catch(() => undefined);
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-2000);
    });
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > StdioProbe.OUT_MAX) child.kill();
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        try {
          const message = JSON.parse(line) as { id?: unknown };
          if (typeof message?.id === 'number') waiting.get(message.id)?.(message);
        } catch {
          // JSON이 아닌 줄은 넘어간다
        }
      }
    });
    let nextId = 1;
    const send = (method: string, params: object): Promise<object> => {
      const id = nextId++;
      const answer = new Promise<object>((resolve) => waiting.set(id, resolve));
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      return Promise.race([answer, ended]).then((message) => StdioProbe.resultOf(message));
    };
    try {
      await send('initialize', {
        protocolVersion: McpProbe.PROTOCOL,
        capabilities: {},
        clientInfo: { name: 'moida-runner', version: '1' },
      });
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`,
      );
      const found: ProbedTool[] = [];
      let cursor: string | null = null;
      for (let page = 0; ; page++) {
        const result = (await send('tools/list', cursor ? { cursor } : {})) as {
          tools?: unknown;
          nextCursor?: unknown;
        };
        found.push(...McpProbe.toolsOf(result.tools));
        cursor =
          typeof result.nextCursor === 'string' && result.nextCursor ? result.nextCursor : null;
        if (McpProbe.last(cursor, page, found.length)) return found;
      }
    } finally {
      child.kill();
    }
  }

  private static resultOf(message: object): object {
    const error = (message as { error?: { message?: unknown } }).error;
    if (error)
      throw new ProbeFailed(`MCP 오류: ${Clip.words(String(error.message ?? '알 수 없음'), 200)}`);
    const result = (message as { result?: unknown }).result;
    if (typeof result !== 'object' || result === null) throw new ProbeFailed('MCP 응답이 아니에요');
    return result;
  }
}
