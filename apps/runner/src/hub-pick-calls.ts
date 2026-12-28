import type { Json } from './json';
import { McpClient } from './mcp-client';

/** 책의 명령 하나 (고를 때 보는 것만) */
export interface PickLine {
  readonly name: string;
  readonly summary: string;
  readonly params: unknown;
  readonly hands: readonly string[];
}

/** 이 일의 작업 토큰으로 부르는 도구 (hub_commands · hub_command_run · hub_do · post_update) */
export class HubPickCalls {
  static readonly WAIT_S = 60;
  static readonly SCREEN_WAIT_S = 120;

  constructor(private readonly mcp: McpClient) {}

  static of(mcpUrl: string, runToken: string): HubPickCalls {
    return new HubPickCalls(new McpClient(mcpUrl, runToken));
  }

  /** 지금 부를 만한 명령 (흔들리는 것 빼고)과 대화가 고른 컴퓨터의 OS (옛 서버면 빈 글자) */
  async book(stop: AbortSignal): Promise<{ os: string; lines: PickLine[] }> {
    const body = await this.mcp.call('hub_commands', {}, 0, stop);
    const lines = body
      .list('commands')
      .filter((c) => !c.flag('shaky') && !c.flag('disabled'))
      .map((c) => {
        const hands = c.field('hands');
        return {
          name: c.text('name'),
          summary: c.text('summary'),
          params: c.field('params'),
          hands: Array.isArray(hands) ? hands.map(String) : [],
        };
      });
    return { os: body.text('os'), lines };
  }

  /** 스크립트의 지금 모습 그대로 (id · status · summary · did · result) */
  run(
    input: { name: string; args: object; goal: string; hubId: string; requestId: string },
    stop: AbortSignal,
  ): Promise<Json> {
    return this.mcp.call(
      'hub_command_run',
      {
        name: input.name,
        args: input.args,
        goal: input.goal.slice(0, 500),
        hub_id: input.hubId,
        request_id: input.requestId,
        wait_seconds: HubPickCalls.WAIT_S,
      },
      (HubPickCalls.WAIT_S + 15) * 1000,
      stop,
    );
  }

  /** 화면을 보며 하는 일 하나를 그 컴퓨터의 앱에 맡긴다 */
  screen(
    input: {
      goal: string;
      app: string | null;
      url: string | null;
      hubId: string;
      requestId: string;
    },
    stop: AbortSignal,
  ): Promise<Json> {
    return this.mcp.call(
      'hub_do',
      {
        goal: input.goal,
        ...(input.app ? { app: input.app } : {}),
        ...(input.app && input.url ? { url: input.url } : {}),
        hub_id: input.hubId,
        request_id: input.requestId,
        wait_seconds: HubPickCalls.SCREEN_WAIT_S,
      },
      (HubPickCalls.SCREEN_WAIT_S + 15) * 1000,
      stop,
    );
  }

  /** 대화에 한 줄 먼저 보인다. 못 보내도 일은 그대로 간다 */
  async tell(text: string, stop: AbortSignal): Promise<void> {
    try {
      await this.mcp.call('post_update', { kind: 'progress', text }, 0, stop);
    } catch {}
  }
}
