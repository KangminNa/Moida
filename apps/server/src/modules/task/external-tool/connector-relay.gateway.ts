import type { IncomingMessage } from 'node:http';
import { Injectable } from '@nestjs/common';
import { ExternalFailure } from '../../platform';
import { PublicHttpsGateway } from '../web/public-https.gateway';

/** 원격 MCP에 그대로 넘길 요청 하나 */
export interface RelayRequest {
  readonly method: 'POST' | 'DELETE';
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | null;
}

// 원격 MCP(Streamable HTTP)에 요청 하나를 넘기고 답을 흘려 받는다. 붙는 규칙(https만 · 내부망 막기)은 PublicHttpsGateway.
// 다른 주소로 넘기면(3xx) 따라가지 않는다: 토큰을 실은 요청이 다른 곳으로 가지 않게. 본문은 읽지 않고 그대로 돌려준다
@Injectable()
export class ConnectorRelayGateway extends PublicHttpsGateway {
  protected readonly name = '연결한 MCP';
  protected readonly agent = 'Moida/1.0 (MCP relay)';
  /** 도구 하나가 도는 시간까지 (답의 끝까지) */
  protected override readonly timeoutMs = 10 * 60_000;

  send(url: string, ask: RelayRequest, gone: AbortSignal): Promise<IncomingMessage> {
    return this.call(async (late) => {
      const target = await this.pin(new URL(url));
      const signal = AbortSignal.any([late, gone]);
      const res = await this.open(target, ask.method, ask.headers, ask.body, signal);
      const status = res.statusCode ?? 0;
      if (status === 401 || status === 403) {
        res.destroy();
        throw new ExternalFailure(
          `토큰을 거절했어요 (${status}). 설정 › MCP에서 다시 연결해 주세요`,
        );
      }
      if (status >= 300 && status < 400) {
        res.destroy();
        throw new ExternalFailure('다른 주소로 넘겨서 따라가지 않았어요');
      }
      return res;
    });
  }
}
