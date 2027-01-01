import { DomainError } from '../../platform';
import { PublicHttpsGateway } from '../web/public-https.gateway';

// 주소에 MCP인지 직접 묻는다 (docs/MCP.md 13장): initialize 한 번. 공개 https에만 붙는 규칙은 PublicHttpsGateway.
// 리다이렉트는 따라가지 않는다. 답의 글은 쓰지 않고 모양만 본다
export class McpAskGateway extends PublicHttpsGateway {
  private static readonly MAX_BYTES = 256 * 1024;
  private static readonly HELLO = JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'Moida', version: '1.0' },
    },
  });
  protected readonly name = 'MCP 주소 확인';
  protected readonly agent = 'Moida/1.0 (MCP client)';
  protected override readonly timeoutMs = 5_000;

  /** open: 로그인 없이 답함 · login: 로그인이나 키를 달라고 함 · null: MCP가 아니거나 닿지 않음 */
  async ask(address: string): Promise<'open' | 'login' | null> {
    try {
      const target = await this.pin(new URL(address));
      return await this.call(async (signal) => {
        const headers = {
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json',
        };
        const res = await this.open(target, 'POST', headers, McpAskGateway.HELLO, signal);
        const { statusCode: status } = res;
        const type = String(res.headers['content-type'] ?? '');
        if (status === 401) {
          res.destroy();
          return /bearer/i.test(String(res.headers['www-authenticate'] ?? '')) ? 'login' : null;
        }
        if (status !== 200 || !/^(application\/json|text\/event-stream)/.test(type)) {
          res.destroy();
          return null;
        }
        // 흘려보내는 답은 끝나지 않을 수 있어 모양만 보고 끊는다
        if (type.startsWith('text/event-stream')) {
          res.destroy();
          return 'open';
        }
        const body = await PublicHttpsGateway.readAll(res, McpAskGateway.MAX_BYTES);
        const said = PublicHttpsGateway.json(body.toString('utf8')) as { jsonrpc?: unknown } | null;
        return said?.jsonrpc === '2.0' ? 'open' : null;
      });
    } catch (error) {
      if (error instanceof DomainError) return null;
      throw error;
    }
  }
}
