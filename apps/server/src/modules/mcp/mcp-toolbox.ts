import { Injectable, type OnApplicationBootstrap } from '@nestjs/common';
import { CalendarTools } from '../calendar';
import { DriveTools } from '../drive';
import {
  type BaseTool,
  CapabilityRegistry,
  PackageCapability,
  PackageService,
  PackageTool,
  PlatformTools,
  PluginRegistry,
  type ToolTextBody,
  ToolTexts,
} from '../platform';
import { CapabilityService, TaskTools } from '../task';
import { VaultTools } from '../vault';
import { WorkshopTools } from '../workshop';
import { CapabilityTool } from './capability.tool';
import instructions from './mcp.instructions.ko.json';

// AI 도구에게 여는 MCP 도구 모음. 도구는 각 모듈의 목록(`*-tools.ts`)에 더하고, 여기서는 모듈별 목록을 모으기만 한다.
// 기능 패키지의 도구(목록 파일 tools)는 요청마다 지금 동작 중인 것을 더한다 (켜고 끄면 재시작 없이 바뀐다).
// 능력(Moida 2 S1)의 도구는 모듈이 등록을 마친 뒤(onApplicationBootstrap) 등록부에서 한 번 만든다.
@Injectable()
export class McpToolbox implements OnApplicationBootstrap {
  /**
   * AI 도구가 붙을 때 받는 안내 (MCP instructions). 글은 코드가 아니라 mcp.instructions.ko.json에 둔다 (AI가 읽는 글).
   * 스킬이 없는 도구도 이것만 보고 저장할 수 있게 앞 512자 안에 순서가 다 들어가게 쓴다 (Codex는 앞부분만 읽는다).
   * 순서를 바꾸면 skills/moida-save도 함께 고친다
   */
  static readonly INSTRUCTIONS = instructions.instructions.join('\n');

  /** 모듈 목록의 도구 + 능력의 도구 (능력의 도구는 시작을 마친 뒤 더한다) */
  tools: readonly BaseTool[];
  /** 코어 도구의 글: 모듈마다 설명서(<모듈>.tools.ko.json)를 합친 것 */
  readonly texts: ToolTexts;

  constructor(
    vault: VaultTools,
    task: TaskTools,
    workshop: WorkshopTools,
    calendar: CalendarTools,
    drive: DriveTools,
    platform: PlatformTools,
    private readonly registry: PluginRegistry,
    private readonly packages: PackageService,
    private readonly capabilities: CapabilityRegistry,
    private readonly caller: CapabilityService,
  ) {
    this.tools = [
      ...vault.tools,
      ...task.tools,
      ...workshop.tools,
      ...calendar.tools,
      ...drive.tools,
      ...platform.tools,
    ];
    this.texts = ToolTexts.of(
      vault.texts,
      task.texts,
      workshop.texts,
      calendar.texts,
      drive.texts,
      platform.texts,
    );
  }

  onApplicationBootstrap(): void {
    const registered = this.capabilities.exposed();
    const fromCapabilities = registered.map((c) => new CapabilityTool(c, this.caller));
    this.tools = [...this.tools, ...fromCapabilities];
    // 설명서가 코드와 맞지 않으면 서버가 뜨지 않는다: 설명 없는 도구 · 칸이 AI에게 나가지 않게
    const problems = this.texts.problems(this.tools);
    if (problems.length > 0)
      throw new Error(
        `도구 설명서(<모듈>.tools.ko.json)가 코드와 맞지 않아요\n${problems.join('\n')}`,
      );
  }

  /**
   * 도구의 기본 글: 코어 도구는 설명서, 기능 패키지의 도구는 목록 파일(moida-plugin.json)의 글.
   * 주인이 콘솔 "도구 설명"에서 쌓은 판이 그 위에 얹힌다 (ToolTextQuery.describe)
   */
  defaultText(tool: BaseTool): ToolTextBody {
    // 기능 패키지의 능력 (플러그인 API 0.24): 목록 파일 capabilities의 글
    if (tool instanceof CapabilityTool && tool.capability instanceof PackageCapability)
      return tool.capability.text;
    if (tool instanceof PackageTool)
      return { description: tool.description, input: ToolTexts.read(tool.inputSchema) };
    return this.texts.text(tool.name) ?? { description: '' };
  }

  /** 기능 패키지의 도구인가 (콘솔 목록에서 나눠 보인다) */
  isPlugin(tool: BaseTool): boolean {
    return tool instanceof PackageTool;
  }

  /** 코어 모듈의 도구와 지금 동작 중인 기능 패키지의 도구 */
  toolsNow(): readonly BaseTool[] {
    const fromPackages = this.registry
      .packageTools()
      .map(({ name, spec, found }) => new PackageTool(name, spec, found, this.packages));
    // 동작 중인 기능 패키지의 능력 (플러그인 API 0.24, Moida 2 S1-c): 켜고 끄면 재시작 없이 바뀐다
    const capabilities = this.registry
      .packageCapabilities()
      .map((capability) => new CapabilityTool(capability, this.caller));
    return [...this.tools, ...fromPackages, ...capabilities];
  }
}
