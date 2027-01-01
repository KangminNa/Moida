import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { FindConnectInput } from './connect.input';
import { ConnectQuery } from './connect.query';
import type { ConnectFoundView } from './connect.view';
import { ServicesHereQuery } from './services-here.query';
import type { ServicesHereView } from './services-here.view';

// Moida 앱의 연결 화면만 쓴다 (docs/MCP.md 13장): 권한 hub는 앱의 로그인에만 있어 Moda에는 보이지 않는다.
// 더하기 · 로그인 · 키는 웹에서 한다 (로그인 서버가 사람의 브라우저로 돌아온다)

/** services_here: 팀이 붙여 둔 서비스 */
@Injectable()
export class ServicesHereTool extends BaseTool {
  readonly name = 'services_here';
  override readonly team = true;
  readonly scope = Actor.HUB;
  readonly readOnly = true;
  override readonly polled = true;
  readonly inputSchema = { properties: {} };

  constructor(private readonly query: ServicesHereQuery) {
    super();
  }

  handle(actor: Actor): Promise<ServicesHereView> {
    return this.query.list(actor);
  }
}

/** service_find: 이름이나 주소로 붙이는 길 찾기. 관리자의 앱만 */
@Injectable()
export class ServiceFindTool extends BaseTool {
  readonly name = 'service_find';
  readonly scope = Actor.HUB;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: { q: { type: 'string', maxLength: 300 } },
    required: ['q'],
  };

  constructor(private readonly query: ConnectQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ConnectFoundView> {
    return this.query.findHere(actor, FindConnectInput.from(raw));
  }
}
