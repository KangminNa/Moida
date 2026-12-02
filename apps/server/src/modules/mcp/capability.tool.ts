import {
  type Actor,
  type BaseCapability,
  BaseTool,
  CapabilityGate,
  type ToolAnswer,
} from '../platform';
import type { CapabilityService } from '../task';

// 능력 하나를 MCP 도구로 연다 (Moida 2 S1, docs/운영.md 8.1). 이름은 능력 이름의 점을 밑줄로 (blog.post.publish → blog_post_publish).
// 승인을 거치는 능력에는 request_id(다시 보낼 때 같은 값) · note(관리자에게 남길 말)를 더한다. 처리는 task의 부르기 하나
export class CapabilityTool extends BaseTool {
  readonly name: string;
  readonly scope: string;
  readonly readOnly: boolean;
  override readonly destructive: boolean;
  override readonly idempotent: boolean;
  readonly inputSchema: Readonly<Record<string, unknown>>;

  constructor(
    private readonly capability: BaseCapability<unknown>,
    private readonly caller: CapabilityService,
  ) {
    super();
    const { effects } = capability;
    this.name = capability.toolName;
    this.scope = capability.scope;
    this.readOnly = CapabilityGate.readOnly(effects);
    this.destructive = effects.includes('delete');
    const approves = CapabilityGate.approves(effects);
    this.idempotent = approves;
    this.inputSchema = approves
      ? CapabilityTool.asking(capability.inputSchema)
      : capability.inputSchema;
  }

  handle(actor: Actor, raw: unknown): Promise<ToolAnswer> {
    return this.caller.invoke(actor, this.capability, raw);
  }

  /** 승인을 거치는 능력의 입력: 능력의 칸 + request_id(필수) · note */
  private static asking(schema: Readonly<Record<string, unknown>>): Record<string, unknown> {
    const properties = (schema.properties ?? {}) as Record<string, unknown>;
    const required = (schema.required ?? []) as string[];
    return {
      ...schema,
      properties: {
        request_id: { type: 'string', maxLength: 200 },
        ...properties,
        note: { type: 'string', maxLength: 8000 },
      },
      required: ['request_id', ...required],
    };
  }
}
