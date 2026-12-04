import { BaseEntity, RuleViolation } from '../../platform';
import type { SkillDraftFields } from './skill-draft';

/** 관리자가 준 가져오기 칸 (ImportSkillInput) */
export type SkillImportAsk = {
  url: string;
  name: string | null;
  useWhen: string | null;
  roles: readonly string[];
  note: string | null;
};

// 바깥 스킬 가져오기 (docs/운영.md 13.5 P7). 상태 없음. 받은 SKILL.md(믿지 않는 글)를 제안의 칸으로 바꾼다:
// 앞부분(--- … ---)의 name · description은 관리자가 칸을 비웠을 때만 쓰고, 본문은 앞부분 뒤. 앞부분은 서버가 다시 만든다
// (SkillDraft.files). 길이 · 위험한 글 · 이름 규칙은 SkillDraft.open이 SkillRisks로 본다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 변환 한 곳. 스킬 제안 서비스가 쓴다
export class SkillImport {
  /** 바깥 설명에 "쓴다"가 없을 때 붙이는 끝 (저장소 스킬 검사의 use_when 규칙) */
  private static readonly USE_SUFFIX = ' — 이런 일에 쓴다';
  private static readonly HEAD = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;

  static fields(text: string, ask: SkillImportAsk): SkillDraftFields {
    const head = SkillImport.HEAD.exec(text);
    const meta = SkillImport.meta(head?.[1] ?? '');
    const body = head ? text.slice(head[0].length) : text;
    const name = (ask.name ?? meta.name ?? '').trim().toLowerCase();
    if (name === '') throw new RuleViolation('스킬 이름을 적어 주세요 (앞부분에 name이 없어요)');
    const said = (ask.useWhen ?? meta.description ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ');
    if (said.trim() === '') throw new RuleViolation('언제 쓰는지(use_when)를 적어 주세요');
    const useWhen = said.includes('쓴다')
      ? said
      : `${said.slice(0, 1024 - SkillImport.USE_SUFFIX.length)}${SkillImport.USE_SUFFIX}`;
    return {
      requestId: BaseEntity.newId(),
      action: 'write',
      name,
      roles: ask.roles,
      description: useWhen,
      body,
      sourceUrl: ask.url,
      note: (ask.note ?? '바깥에서 가져온 스킬').slice(0, 500),
    };
  }

  /** 앞부분의 한 줄 값 (name · description만, 따옴표는 벗긴다) */
  private static meta(head: string): { name: string | null; description: string | null } {
    const pick = (key: string) => {
      const line = head.split(/\r?\n/).find((l) => l.startsWith(`${key}:`));
      const value =
        line
          ?.slice(key.length + 1)
          .trim()
          .replace(/^["']|["']$/g, '') ?? '';
      return value === '' ? null : value;
    };
    return { name: pick('name'), description: pick('description') };
  }
}
