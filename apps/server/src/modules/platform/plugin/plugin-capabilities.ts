import type { ToolTextBody } from '../base/tool-texts';
import type { CapabilityEffect } from '../capability/capability';
import { CapabilityGate } from '../capability/capability-gate.policy';

/**
 * 기능 패키지의 능력 하나 (목록 파일 capabilities의 한 항목, 플러그인 API 0.24, Moida 2 S1-c).
 * 승인을 거치는 동작만 받는다: 에이전트가 도구로 부르면 코어가 대상(target 종류 · 입력의 id 칸 · version 칸, 없으면 버전 1)으로 결재를 올리고,
 * 승인 뒤 실행은 지금처럼 패키지가 task.approval.granted를 받아 한다
 */
export interface PackageCapabilitySpec {
  readonly effects: readonly CapabilityEffect[];
  /** 결재의 대상 종류 (예: email_send) */
  readonly target: string;
  /** 대상 id를 받는 입력 칸 (예: send_id) */
  readonly id: string;
  /** 대상 버전을 받는 입력 칸 (패키지가 승인 뒤 버전을 맞춰 보는 대상만, 예: version). 없으면 버전 1 */
  readonly version: string | null;
  /** AI가 읽는 도구의 글 (설명 · 칸마다: id 칸 · request_id · note) */
  readonly text: ToolTextBody;
}

// 목록 파일 capabilities 읽기 (plugin-manifest.ts가 길어지지 않게 PluginAppSide처럼 따로). 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 목록 파일의 한 칸을 읽는 한 곳
export class PluginCapabilities {
  private static readonly NAME = /^[a-z][a-z_]*(\.[a-z][a-z_]*){1,3}$/;
  private static readonly FIELD = /^[a-z][a-z_]{1,39}$/;

  static of(raw: unknown, problems: string[]): ReadonlyMap<string, PackageCapabilitySpec> {
    const found = new Map<string, PackageCapabilitySpec>();
    for (const [name, value] of Object.entries((raw ?? {}) as Record<string, unknown>)) {
      const spec = (value ?? {}) as Record<string, unknown>;
      const effects = Array.isArray(spec.effects) ? (spec.effects as CapabilityEffect[]) : [];
      const input = (spec.input ?? {}) as Record<string, unknown>;
      const id = String(spec.id ?? '');
      const version = spec.version === undefined ? null : String(spec.version);
      if (version !== null && !PluginCapabilities.FIELD.test(version))
        problems.push(`능력 ${name}의 version 칸 이름이 아니에요`);
      if (!PluginCapabilities.NAME.test(name))
        problems.push(`능력 이름의 모양이 아니에요: ${name}`);
      if (!effects.every((e) => CapabilityGate.EFFECTS.includes(e)) || effects.length === 0)
        problems.push(`능력 ${name}의 effects를 모르겠어요`);
      else if (!CapabilityGate.approves(effects))
        problems.push(`능력 ${name}은 승인을 거치는 효과만 받아요 (도구는 tools로)`);
      if (
        !PluginCapabilities.FIELD.test(String(spec.target ?? '')) ||
        !PluginCapabilities.FIELD.test(id)
      )
        problems.push(`능력 ${name}에 target · id가 없어요`);
      const texts = [spec.description, input[id], input.request_id, input.note];
      if (version !== null) texts.push(input[version]);
      if (!texts.every((t) => typeof t === 'string' && t.trim() !== ''))
        problems.push(
          `능력 ${name}에 description과 input(${id} · request_id · note)의 글이 있어야 해요`,
        );
      found.set(name, {
        effects,
        target: String(spec.target ?? ''),
        id,
        version,
        text: {
          description: String(spec.description ?? ''),
          input: {
            request_id: String(input.request_id ?? ''),
            [id]: String(input[id] ?? ''),
            ...(version === null ? {} : { [version]: String(input[version] ?? '') }),
            note: String(input.note ?? ''),
          },
        },
      });
    }
    return found;
  }
}
