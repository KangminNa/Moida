import { BaseEntity, Conflict, TableEntity } from '../../platform';
import type { NoteEndedHow, NoteKind, NoteNew, NoteRow } from '../session.tables';

/** 모델이 뽑고 서버가 근거를 본 줄 하나 */
export interface NoteLine {
  readonly kind: NoteKind;
  readonly text: string;
  /** 근거 회차 (승인이면 제안이 있는 앞 회차부터) */
  readonly fromN: number;
  readonly n: number;
}

/** 다른 세션의 어느 회차에서 어떻게 끝났나 */
export interface NoteEndedAt {
  readonly sessionId: string;
  readonly n: number;
  readonly how: NoteEndedHow;
}

/**
 * 지난 세션의 결론 한 줄 (session.notes, docs/세션.md 13장). 글과 근거는 바뀌지 않는다 (트리거가 막는다).
 * 사람이 쓰거나 끈 것은 AI가 다시 바꾸지 못한다 (원칙 3)
 */
export class SessionNote extends TableEntity<NoteRow, NoteNew> {
  static of(spaceId: string, sessionId: string, line: NoteLine, now: Date): SessionNote {
    return new SessionNote(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        session_id: sessionId,
        from_n: line.fromN,
        n: line.n,
        kind: line.kind,
        note: line.text,
        state: 'active',
        written_by: 'ai',
        closed_by: null,
        replaced_by: null,
        ended_session_id: null,
        ended_n: null,
        ended_how: null,
        kept_at: null,
        created_at: now,
        updated_at: now,
        version: 1,
      },
      true,
    );
  }

  static restore(row: NoteRow): SessionNote {
    return new SessionNote(row);
  }

  get text(): string {
    return this.row.note;
  }

  get sessionId(): string {
    return this.row.session_id;
  }

  /** 뒤 회차에서 뒤집히거나 끝났다. 사람이 쓰거나 다시 켠 줄 · 이미 끈 줄은 그대로. 껐으면 true */
  ended(now: Date): boolean {
    const byPerson = this.row.written_by === 'person' || this.row.kept_at !== null;
    if (byPerson || this.row.state === 'off') return false;
    this.close('ai', null, now);
    return true;
  }

  /** "남음"이 뒤의 다른 세션에서 끝났다 (13c장): 어디서 어떻게 끝났는지 적고 끈다. 껐으면 true */
  endedIn(at: NoteEndedAt, now: Date): boolean {
    if (this.row.kind !== 'left' || at.sessionId === this.row.session_id) return false;
    if (!this.ended(now)) return false;
    this.put('ended_session_id', at.sessionId);
    this.put('ended_n', at.n);
    this.put('ended_how', at.how);
    return true;
  }

  /** 사람이 켜고 끈다 */
  turn(on: boolean, now: Date): void {
    this.assertLast();
    if (on === (this.row.state === 'active')) return;
    if (!on) {
      this.close('person', null, now);
      return;
    }
    this.put('state', 'active');
    this.put('closed_by', null);
    this.put('ended_session_id', null);
    this.put('ended_n', null);
    this.put('ended_how', null);
    this.put('kept_at', now);
    this.put('updated_at', now);
  }

  /** 사람이 글을 고친다: 이 줄은 끄고 사람이 쓴 새 줄을 준다 (근거 회차는 그대로) */
  rewrite(text: string, now: Date): SessionNote {
    this.assertLast();
    const fresh = new SessionNote(
      {
        ...this.row,
        id: BaseEntity.newId(),
        note: text,
        state: 'active',
        written_by: 'person',
        closed_by: null,
        replaced_by: null,
        ended_session_id: null,
        ended_n: null,
        ended_how: null,
        kept_at: null,
        created_at: now,
        updated_at: now,
        version: 1,
      },
      true,
    );
    this.close('person', fresh.id, now);
    return fresh;
  }

  private assertLast(): void {
    if (this.row.replaced_by) throw new Conflict('새 글로 바뀐 결론이에요');
  }

  private close(by: 'ai' | 'person', replacedBy: string | null, now: Date): void {
    this.put('state', 'off');
    this.put('closed_by', by);
    this.put('replaced_by', replacedBy);
    this.put('updated_at', now);
  }
}
