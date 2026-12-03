import { SkillFiles } from './skill-files';

// 시범 전 시험 (Moda 2 S4c 나머지, docs/운영.md 5.2의 5): 서버 검사를 지난 스킬 제안은 시범 · 반영 전에 검토 에이전트가
// 바뀐 줄을 판정한다 (지시문 틀 skill-check, 검토 루프의 판정 JSON과 같은 모양). 통과면 시범(있는 스킬) · 반영(새 스킬),
// 아니면 제안을 버린다. 스킬의 테스트(evals.yaml, 5.1)가 있으면 그 기준으로 본다 (옛 references/evals.md도 읽는다).
// 통과한 있는 스킬은 그 역할의 골든 과제로 한 번 더 잰다 (SkillTrial, 5.2의 5). 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 규칙 한 곳. SkillPilotService가 쓴다
export class SkillCheck {
  static readonly PREFIX = 'skill-check:';
  /** 배우기(-5) · 점검(-6)보다 먼저: 시범을 오래 미루지 않게 */
  static readonly PRIORITY = -4;
  /** 스킬의 테스트 (5.1의 evals): 앞은 evals.yaml, 없으면 옛 참고 글 */
  private static readonly EVALS: readonly string[] = [SkillFiles.EVALS, 'references/evals.md'];
  /** 지시문에 싣는 바뀐 줄 · 시험의 글자 수 (작업의 지시 한도 안에) */
  private static readonly PART_MAX = 6_000;

  /** 제안마다 검토 일 하나 */
  static requestId(draftId: string): string {
    return `${SkillCheck.PREFIX}${draftId}`;
  }

  /** 검토 일의 request_id → 제안 id. 검토 일이 아니면 null */
  static draftOf(requestId: string | null): string | null {
    return requestId?.startsWith(SkillCheck.PREFIX)
      ? requestId.slice(SkillCheck.PREFIX.length)
      : null;
  }

  static title(name: string): string {
    return `스킬 시험: ${name}`;
  }

  /** 지시문 틀 skill-check의 자리: 지금 판에서 빠진 줄 · 더한 줄 (SKILL.md), 시험, 제안의 메모 */
  static fields(
    name: string,
    current: SkillFiles | null,
    proposed: SkillFiles,
    note: string,
  ): Record<string, string> {
    const before = (current?.file('SKILL.md') ?? '').split('\n');
    const after = (proposed.file('SKILL.md') ?? '').split('\n');
    const had = new Set(before);
    const has = new Set(after);
    const cut = (lines: readonly string[]) =>
      lines
        .filter((l) => l.trim())
        .join('\n')
        .slice(0, SkillCheck.PART_MAX) || '(없음)';
    const evals = SkillCheck.evalsOf(proposed) ?? (current ? SkillCheck.evalsOf(current) : null);
    return {
      name,
      fresh: current === null ? 'true' : '',
      removed: cut(before.filter((l) => !has.has(l))),
      added: cut(after.filter((l) => !had.has(l))),
      evals: evals ? evals.slice(0, SkillCheck.PART_MAX) : '',
      note: note || '(없음)',
    };
  }

  private static evalsOf(files: SkillFiles): string | null {
    for (const path of SkillCheck.EVALS) {
      const text = files.file(path);
      if (text) return text;
    }
    return null;
  }
}
