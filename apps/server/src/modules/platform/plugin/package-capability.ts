import { Actor, type ApprovedActor } from '../base/actor';
import { BaseRequest } from '../base/base-request';
import type { ToolTextBody } from '../base/tool-texts';
import {
  type ApprovedCall,
  BaseCapability,
  type CapabilityEffect,
  type CapabilityTarget,
} from '../capability/capability';
import type { PackageCapabilitySpec } from './plugin-capabilities';

/** 능력 도구의 입력: 대상 id와 (있으면) 버전 */
class PackageCapabilityInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
  ) {
    super();
  }

  static from(raw: unknown, field: string, version: string | null): PackageCapabilityInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new PackageCapabilityInput(
          f.uuid(field),
          version === null ? 1 : f.integer(version, 0, 2_147_483_647),
        ),
    );
  }
}

// 기능 패키지의 능력 하나 (플러그인 API 0.24, Moida 2 S1-c): 목록 파일 capabilities에서 만든다 (동작 중인 패키지만, PluginRegistry).
// 부르면 코어가 결재를 올린다. 승인 뒤 실행은 패키지가 task.approval.granted를 받아 하므로 runApproved는 할 일이 없다
export class PackageCapability extends BaseCapability<PackageCapabilityInput> {
  readonly scope = Actor.WRITE;
  readonly effects: readonly CapabilityEffect[];
  readonly inputSchema: Readonly<Record<string, unknown>>;
  /** AI가 읽는 도구의 글 (목록 파일) */
  readonly text: ToolTextBody;

  constructor(
    readonly name: string,
    private readonly spec: PackageCapabilitySpec,
  ) {
    super();
    this.effects = spec.effects;
    this.text = spec.text;
    const version = spec.version;
    this.inputSchema = {
      properties: {
        [spec.id]: { type: 'string', format: 'uuid' },
        ...(version === null ? {} : { [version]: { type: 'integer', minimum: 0 } }),
      },
      required: version === null ? [spec.id] : [spec.id, version],
    };
  }

  input(raw: unknown): PackageCapabilityInput {
    return PackageCapabilityInput.from(raw, this.spec.id, this.spec.version);
  }

  /** 대상은 패키지의 것이라 코어는 버전을 모른다: version 칸이 있으면 받은 값(패키지가 승인 뒤 맞춰 본다), 없으면 1 */
  override async target(_actor: Actor, input: PackageCapabilityInput): Promise<CapabilityTarget> {
    return { kind: this.spec.target, id: input.id, version: input.version };
  }

  /** 패키지가 승인 이벤트를 받아 실행한다 */
  override async runApproved(_actor: ApprovedActor, _call: ApprovedCall): Promise<void> {}
}
