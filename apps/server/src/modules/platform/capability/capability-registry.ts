import { Injectable } from '@nestjs/common';
import { NotFound } from '../base/errors';
import type { BaseCapability } from './capability';
import { CapabilityGate } from './capability-gate.policy';

// 능력 등록부 (Moida 2 S1, docs/운영.md 8.1): 능력을 가진 모듈이 onModuleInit에서 한 번 register하고,
// task(부르기 · 승인 뒤 실행)와 mcp(도구 만들기)가 묻는다. platform은 능력이 무엇을 하는지 모른다.
// 등록할 때 선언이 문과 맞는지 본다: 승인을 거치는 능력은 대상 · 승인 뒤 실행이, 바로 하는 능력은 실행이 있어야 한다.
@Injectable()
export class CapabilityRegistry {
  /** 이름: 소문자 · 밑줄 마디를 점으로 2~4개 (예: blog.post.publish) */
  private static readonly NAME = /^[a-z][a-z_]*(\.[a-z][a-z_]*){1,3}$/;
  private readonly capabilities = new Map<string, BaseCapability<unknown>>();

  register(capability: BaseCapability<unknown>): void {
    const { name } = capability;
    if (!CapabilityRegistry.NAME.test(name))
      throw new Error(`능력 이름의 모양이 아니에요: ${name}`);
    if (this.capabilities.has(name)) throw new Error(`이미 등록한 능력이에요: ${name}`);
    if (CapabilityGate.approves(capability.effects)) {
      if (!capability.runApproved)
        throw new Error(`승인을 거치는 능력에는 runApproved가 있어야 해요: ${name}`);
      if (capability.exposed && !capability.target)
        throw new Error(`도구로 여는 승인 능력에는 target이 있어야 해요: ${name}`);
    } else if (!capability.run) throw new Error(`바로 하는 능력에는 run이 있어야 해요: ${name}`);
    else if (!capability.exposed) throw new Error(`바로 하는 능력은 도구로 열어야 해요: ${name}`);
    this.capabilities.set(name, capability);
  }

  has(name: string): boolean {
    return this.capabilities.has(name);
  }

  /** 이름으로 찾는다. 없으면 404 */
  get(name: string): BaseCapability<unknown> {
    const found = this.capabilities.get(name);
    if (!found) throw new NotFound(`없는 능력이에요: ${name}`);
    return found;
  }

  /** 등록한 순서대로 */
  all(): readonly BaseCapability<unknown>[] {
    return [...this.capabilities.values()];
  }

  /** MCP 도구로 여는 것만 */
  exposed(): readonly BaseCapability<unknown>[] {
    return this.all().filter((c) => c.exposed);
  }
}
