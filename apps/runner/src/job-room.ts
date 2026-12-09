import { ReceivedVersion } from './handoff-inputs';
import type { Job } from './job';
import type { Json } from './json';
import type { PromptPack } from './prompt-pack';

/** 기억의 칸 (서버 workshop.brief_lines.section 값 목록과 같은 차례, 제목은 틀 room이 단다) */
const SECTIONS = ['goal', 'decision', 'rejected', 'feedback', 'question', 'next'] as const;

/** 쓴 쪽 (서버 by_kind) */
const BY: Readonly<Record<string, string>> = { owner: '관리자', agent: '에이전트' };

/** 작업 종류 (서버 workshop.rooms.kind) */
const ROOM_KINDS: Readonly<Record<string, string>> = {
  design: '디자인',
  code: '코드',
  browser: '브라우저',
  video: '영상',
  blog: '블로그',
};

/** 결과물 종류 (서버 workshop.items.kind) */
const ITEM_KINDS: Readonly<Record<string, string>> = {
  post: '글',
  file: '파일',
  draft: '시안',
  penpot: 'Penpot',
  card: '카드뉴스',
  link: '링크',
  video: '영상',
};

/** 템플릿 종류 (서버 workshop.templates.kind) */
const KINDS: Readonly<Record<string, string>> = { post: '글', card: '카드뉴스', screen: '화면' };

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
    private readonly templates: readonly string[],
    private readonly received: readonly string[],
    /** 받은 버전의 파일 목록 (K3b-1: 코드 칸이 inputs/handoff/에 받는다) */
    readonly versions: readonly ReceivedVersion[],
  ) {}

  static of(job: Job): JobRoom | null {
    return job.notes.find((n): n is JobRoom => n instanceof JobRoom) ?? null;
  }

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
      room.list('templates').map((t) => JobRoom.template(t)),
      room.list('received').map((r) => JobRoom.handed(r)),
      room.list('received').map((r) => ReceivedVersion.from(r)),
    );
  }

  /**
   * 앞 작업에서 받은 것 하나 (H 넘겨주기, docs/작업장.md 18장): 어디서 · 무엇의 몇 번째 버전 · 메모 · 글 앞부분 · 링크.
   * 내 결과물에서 온 버전은 output_id로 get_output을 부른다
   */
  private static handed(r: Json): string {
    const from = r.child('from_room');
    const item = r.child('item');
    const version = r.child('version');
    const link = r.field('link') === undefined || r.field('link') === null ? null : r.child('link');
    const body = r.optionalText('body')?.trim() ?? '';
    const note = r.optionalText('note')?.trim() ?? '';
    const output = r.optionalText('output_id');
    return [
      `- **${item.optionalText('title') ?? ''}** (${ITEM_KINDS[item.optionalText('kind') ?? ''] ?? '결과물'} v${version.optionalNumber('n') ?? 0}, version_id: ${version.optionalText('id') ?? ''}) ← ${from.optionalText('name') ?? ''} (${ROOM_KINDS[from.optionalText('kind') ?? ''] ?? '작업'})`,
      note === '' ? null : `메모: ${note}`,
      link ? `링크: ${link.optionalText('url') ?? ''}` : null,
      output ? `파일: get_output으로 (output_id: ${output})` : null,
      body === '' ? null : `${r.flag('body_cut') ? '앞부분' : '본문'}:\n${body}`,
    ]
      .filter((l) => l !== null)
      .join('\n');
  }

  /** 고른 템플릿 하나 (W4a, docs/작업장.md 15.1): 이름 · 종류 · 버전 · 규칙 한 줄 · 안내 */
  private static template(t: Json): string {
    const kind = KINDS[t.optionalText('kind') ?? ''] ?? '템플릿';
    const rules = t.field('rules') === undefined ? null : t.child('rules');
    const parts: string[] = [];
    if (rules) {
      const banned = rules.texts('banned');
      if (banned.length > 0) parts.push(`쓰지 않을 말: ${banned.join(', ')}`);
      const min = rules.optionalNumber('minChars');
      const max = rules.optionalNumber('maxChars');
      if (min !== null || max !== null) parts.push(`글자 수(공백 빼고) ${min ?? ''}~${max ?? ''}`);
      const heading = rules.optionalNumber('headingMax');
      if (heading !== null) parts.push(`제목은 ${'#'.repeat(heading)}까지`);
    }
    const guide = t.optionalText('guide')?.trim() ?? '';
    return [
      `- **${t.optionalText('name') ?? ''}** (${kind} 템플릿 v${t.optionalNumber('n') ?? 0}, template_id: ${t.optionalText('id') ?? ''})`,
      parts.length > 0 ? `기계 검사: ${parts.join(' · ')}` : null,
      guide === '' ? null : guide,
    ]
      .filter((l) => l !== null)
      .join('\n');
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
      kind: ROOM_KINDS[this.kind] ?? '작업',
      roomGoal: this.goal === '' ? null : this.goal,
      ...brief,
      empty,
      changes: changes === '' ? null : changes,
      since:
        this.since === null ? '최근 14일' : `${this.since.slice(0, 16).replace('T', ' ')} 이후`,
      lead: this.lead,
      browser: this.kind === 'browser',
      templates: this.templates.length === 0 ? null : this.templates.join('\n\n'),
      received: this.received.length === 0 ? null : this.received.join('\n\n'),
    });
  }
}
