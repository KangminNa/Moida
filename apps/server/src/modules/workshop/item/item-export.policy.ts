import type { BriefLineRow, ItemRow, ItemVersionRow, RoomRow } from '../workshop.tables';

/** 작업 기억 칸의 이름 (웹 BRIEF_SECTION_LABELS와 같다) */
const SECTIONS: Record<BriefLineRow['section'], string> = {
  goal: '목표',
  decision: '결정',
  rejected: '버린 안',
  feedback: '피드백',
  question: '열린 질문',
  next: '다음 할 일',
};

// 내보내기의 이름 · md 모양 (작업장 W4d, docs/작업장.md 15.4). 상태 없음.
// 글 md는 보관 형식의 md처럼 앞부분(frontmatter) + 본문이라 옵시디언에서 그대로 열린다. 글자 값은 JSON 문자열(YAML의 큰따옴표 글)로 적는다
export class ItemExportShape {
  private static readonly NAME_MAX = 80;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: 파일 이름의 제어 문자를 뺀다
  private static readonly UNSAFE = /[/\\:*?"<>|\u0000-\u001f\u007f]+/g;

  /** 파일 이름으로 쓸 제목: 위험한 글자를 빼고 80자, 비면 "결과물" */
  static name(title: string): string {
    const clean = title.replace(ItemExportShape.UNSAFE, ' ').replace(/\s+/g, ' ').trim();
    const cut = Array.from(clean).slice(0, ItemExportShape.NAME_MAX).join('').trim();
    return cut.replace(/^\.+/, '') || '결과물';
  }

  /** 작업 zip 안에서 겹치지 않는 이름: 제목-id 앞 8자 */
  static unique(title: string, id: string): string {
    return `${ItemExportShape.name(title)}-${id.slice(0, 8)}`;
  }

  /** 글 버전 하나의 md */
  static post(
    item: Pick<ItemRow, 'id' | 'title'>,
    version: Pick<ItemVersionRow, 'n' | 'body' | 'created_at'>,
    room: Pick<RoomRow, 'name'>,
  ): string {
    const head = [
      '---',
      'moida_format: 1',
      'moida_type: room_post',
      `moida_id: ${item.id}`,
      `moida_version: ${version.n}`,
      `title: ${JSON.stringify(item.title)}`,
      `room: ${JSON.stringify(room.name)}`,
      `created: ${version.created_at.toISOString()}`,
      '---',
    ];
    return `${head.join('\n')}\n\n${version.body ?? ''}\n`;
  }

  /** 작업 zip의 room.md: 이름 · 종류 · 목표와 끝내지 않은 기억 줄 (칸마다) */
  static room(
    room: Pick<RoomRow, 'id' | 'name' | 'kind' | 'goal'>,
    lines: readonly Pick<BriefLineRow, 'section' | 'body'>[],
    now: Date,
  ): string {
    const head = [
      '---',
      'moida_format: 1',
      'moida_type: room',
      `moida_id: ${room.id}`,
      `title: ${JSON.stringify(room.name)}`,
      `kind: ${room.kind}`,
      `exported: ${now.toISOString()}`,
      '---',
      '',
      `# ${room.name}`,
    ];
    if (room.goal) head.push('', room.goal);
    for (const [section, label] of Object.entries(SECTIONS)) {
      const mine = lines.filter((l) => l.section === section);
      if (mine.length === 0) continue;
      head.push('', `## ${label}`, '', ...mine.map((l) => `- ${l.body.replace(/\n/g, ' ')}`));
    }
    return `${head.join('\n')}\n`;
  }
}
