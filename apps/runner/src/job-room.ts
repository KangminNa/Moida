import type { Json } from './json';
import type { PromptPack } from './prompt-pack';

/** 기억의 칸 (서버 workshop.brief_lines.section 값 목록과 같은 차례, 제목은 틀 room이 단다) */
const SECTIONS = ['goal', 'decision', 'rejected', 'feedback', 'question', 'next'] as const;

/** 쓴 쪽 (서버 by_kind) */
const BY: Readonly<Record<string, string>> = { owner: '관리자', agent: '에이전트', member: '회원' };

/**
 * 작업장의 작업 (next_jobs의 room, docs/작업장.md 14.1 W3a): 이 일이 속한 작업의 기억(브리프) 줄과 지난번 이후 바뀐 것.
 * 일감 다음, 할 일보다 앞에 그린다 (틀 room). 대표의 일에는 끝내기 전에 room_brief로 적으라는 말을 더한다. 없으면 단락이 없다
 */
export class JobRoom {
  private constructor(
    readonly id: string,
    private readonly name: string,
    private readonly goal: string,
    private readonly kind: string,
    private readonly lines: readonly {
      id: string;
      section: string;
      body: string;
      by: string;
      proposed: string | null;
    }[],
    private readonly since: string | null,
    private readonly changes: readonly { at: string; kind: string; by: string; text: string }[],
    private readonly lead: boolean,
  ) {}

  static from(raw: Json): JobRoom | null {
    const value = raw.field('room');
    if (typeof value !== 'object' || value === null) return null;
    const room = raw.child('room');
    const id = room.optionalText('id') ?? '';
    if (id === '') return null;
    const lines = room
      .list('brief')
      .map((l) => ({
        id: l.optionalText('id') ?? '',
        section: l.optionalText('section') ?? '',
        body: l.optionalText('body')?.trim() ?? '',
        by: l.optionalText('by') ?? '',
        proposed: l.optionalText('proposed_end') ?? null,
      }))
      .filter((l) => l.id !== '' && l.body !== '');
    const changes = room
      .list('changes')
      .map((c) => ({
        at: c.optionalText('at') ?? '',
        kind: c.optionalText('kind') ?? '',
        by: c.optionalText('by') ?? '',
        text: c.optionalText('text')?.trim() ?? '',
      }))
      .filter((c) => c.text !== '');
    return new JobRoom(
      id,
      room.optionalText('name')?.trim() ?? '',
      room.optionalText('goal')?.trim() ?? '',
      room.optionalText('kind') ?? '',
      lines,
      room.optionalText('since') ?? null,
      changes,
      raw.field('agent') === undefined ? false : raw.child('agent').flag('lead'),
    );
  }

  /** 지시문 단락 (틀 room): 칸마다 "- 줄 (id · 쓴 쪽)", 바뀐 것은 시각 순서로 */
  part(prompts: PromptPack): string {
    // 칸마다 "- 줄 (id · 쓴 쪽)" 목록, 칸 제목은 틀이 단다
    const brief: Record<string, string | null> = {};
    for (const s of SECTIONS) {
      const lines = this.lines.filter((l) => l.section === s);
      brief[s] =
        lines.length === 0
          ? null
          : lines
              .map(
                (l) =>
                  `- ${l.body} (id: ${l.id} · ${BY[l.by] ?? l.by}${l.proposed ? ` · 끝낼 것 제안함: ${l.proposed}` : ''})`,
              )
              .join('\n');
    }
    const empty = this.lines.length === 0;
    const changes = this.changes
      .map(
        (c) =>
          `- ${c.at.slice(0, 16).replace('T', ' ')} ${c.kind === 'comment' ? '댓글' : '새 버전'} · ${BY[c.by] ?? c.by}: ${c.text}`,
      )
      .join('\n');
    return prompts.fill('room', {
      id: this.id,
      name: this.name,
      kind: this.kind === 'design' ? '디자인' : '블로그',
      roomGoal: this.goal === '' ? null : this.goal,
      ...brief,
      empty,
      changes: changes === '' ? null : changes,
      since:
        this.since === null ? '최근 14일' : `${this.since.slice(0, 16).replace('T', ' ')} 이후`,
      lead: this.lead,
    });
  }
}
