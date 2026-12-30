// 지난 세션의 결론 (docs/세션.md 13장): 세션이 조용해지면 서버 러너의 빠른 모델이 뽑아 둔 줄. 카드(고를 때)와 묶음(답할 때)에
// 원래 대화와 함께 싣는다. 뽑기 · 근거 확인은 서버의 note/가 하고, 여기는 글의 모양과 자리만 정한다. AI는 없다

/** 정함(사람이 정하거나 승인) · 만듦 · 지움(없애거나 바꿈) · 남음(끝나지 않은 일) */
export type NoteKind = 'decided' | 'made' | 'removed' | 'left';

export interface CardNote {
  kind: NoteKind;
  text: string;
  /** 근거 회차 */
  n: number;
}

/** 답할 때 붙이는 결론: 어느 세션의 것인지까지 */
export interface PackNote extends CardNote {
  sessionId: string;
  title: string | null;
  at: number | null;
}

// biome-ignore lint/complexity/noStaticOnlyClass: 서버 · 견주기가 함께 쓰는 결론의 모양 한 곳
export class PlanNotes {
  static readonly KIND: Readonly<Record<NoteKind, string>> = {
    decided: '정함',
    made: '만듦',
    removed: '지움',
    left: '남음',
  };
  static readonly HEAD = '## 지난 세션의 결론';
  /** 목록에 세션마다 싣는 줄 수 */
  static readonly SHOWN = 8;
  /** 묶음 예산에서 결론이 쓸 수 있는 몫. 나머지는 원래 대화 */
  static readonly SHARE = 0.45;
  private static readonly TITLE = 60;

  static line(note: CardNote): string {
    return `[${PlanNotes.KIND[note.kind]}] ${note.text}`;
  }

  /**
   * 목록에 실을 결론을 자리만큼: 새 말의 낱말이 나온 줄 → 지움 → 나중 회차의 차례로 세션마다 하나씩 돌아가며.
   * 자리가 모자라도 한 세션이 다 차지하지 않는다
   */
  static fit(
    lists: readonly (readonly CardNote[])[],
    terms: readonly string[],
    room: number,
  ): CardNote[][] {
    const low = terms.filter((t) => t.length >= 2).map((t) => t.toLowerCase());
    const rank = (n: CardNote) =>
      (low.some((t) => n.text.toLowerCase().includes(t)) ? 2 : 0) + (n.kind === 'removed' ? 1 : 0);
    const ranked = lists.map((notes) =>
      [...notes].sort((a, b) => rank(b) - rank(a) || b.n - a.n).slice(0, PlanNotes.SHOWN),
    );
    const kept = lists.map(() => new Set<CardNote>());
    let left = room;
    for (let k = 0; k < PlanNotes.SHOWN; k++)
      // 최근 세션부터 (목록은 오래된 것이 앞)
      for (let i = ranked.length - 1; i >= 0; i--) {
        const note = ranked[i]?.[k];
        const size = note ? PlanNotes.line(note).length + 3 : 0;
        if (!note || size > left) continue;
        left -= size;
        kept[i]?.add(note);
      }
    return lists.map((notes, i) => notes.filter((n) => kept[i]?.has(n)));
  }

  /** 묶음 맨 앞의 결론 칸. 고른 회차가 근거인 줄이 먼저. 줄이 없으면 빈 글 */
  static block(
    notes: readonly PackNote[],
    picked: readonly { sessionId: string; n: number }[],
    room: number,
  ): string {
    const chosen = new Set(picked.map((p) => `${p.sessionId}:${p.n}`));
    const first = (n: PackNote) => (chosen.has(`${n.sessionId}:${n.n}`) ? 0 : 1);
    const order = [...notes].sort((a, b) => first(a) - first(b));
    const bySession = new Map<string, PackNote[]>();
    let left = room - PlanNotes.HEAD.length - 1;
    for (const note of order) {
      const had = bySession.get(note.sessionId);
      const size =
        PlanNotes.row(note).length + 1 + (had ? 0 : PlanNotes.sessionLine(note).length + 1);
      if (size > left) continue;
      left -= size;
      if (had) had.push(note);
      else bySession.set(note.sessionId, [note]);
    }
    if (bySession.size === 0) return '';
    const blocks = [...bySession.values()].map((rows) =>
      [PlanNotes.sessionLine(rows[0] as PackNote), ...rows.map(PlanNotes.row)].join('\n'),
    );
    return [PlanNotes.HEAD, ...blocks].join('\n');
  }

  private static row(note: PackNote): string {
    return `  - ${PlanNotes.line(note)} (회차 ${note.n})`;
  }

  private static sessionLine(note: PackNote): string {
    const day = note.at === null ? '날짜 모름' : new Date(note.at).toISOString().slice(0, 10);
    const title = (note.title ?? '').replace(/\s+/g, ' ').trim().slice(0, PlanNotes.TITLE);
    return `- ${title || '제목 없음'} (${day}) session_id=${note.sessionId}`;
  }
}
