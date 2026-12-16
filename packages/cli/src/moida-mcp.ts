import { join } from 'node:path';

/** 도구 하나의 답: 값 · 거절({ code, message, reason?, expected?, fields? }) */
export type ToolReply =
  | { value: Record<string, unknown> }
  | { refused: { code: string; message: string; [key: string]: unknown } };

/** 서버가 기기를 받아 주지 않음 (없거나 끊김). 다시 만든다 */
export class DeviceGone extends Error {}

interface DeviceAccess {
  Disconnected: new (...args: unknown[]) => Error;
  callTool(
    key: string,
    tool: string,
    args: object,
    signal: AbortSignal | undefined,
    patient: boolean,
  ): Promise<ToolReply>;
}

// 기기(credentials.json의 키 하나)로 MCP 도구를 부른다. 토큰 갱신 · 잠금은 훅과 같은 hooks/device-access.mjs를 그대로 쓴다
// (갱신 토큰을 두 곳이 따로 다루면 서버가 재사용으로 보고 기기를 끊는다). 기다릴 수 있는 명령이라 patient로 부른다.
export class MoidaMcp {
  private static readonly SCRIPT = join(__dirname, '../hooks/device-access.mjs');
  private static readonly TIMEOUT_MS = 60_000;
  private access: Promise<DeviceAccess> | null = null;

  constructor(private readonly key: string) {}

  async call(tool: string, args: object): Promise<ToolReply> {
    this.access ??= import(MoidaMcp.SCRIPT) as Promise<DeviceAccess>;
    const access = await this.access;
    try {
      return await access.callTool(
        this.key,
        tool,
        args,
        AbortSignal.timeout(MoidaMcp.TIMEOUT_MS),
        true,
      );
    } catch (error) {
      if (error instanceof access.Disconnected) throw new DeviceGone((error as Error).message);
      throw error;
    }
  }
}
