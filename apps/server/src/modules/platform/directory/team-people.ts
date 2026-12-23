import { Injectable } from '@nestjs/common';
import type { Actor } from '../base/actor';
import { RuleViolation } from '../base/errors';

/** 공간의 사람 하나. ownerId는 표의 owner_id와 같은 값이라 관리자면 null */
export interface TeamPerson {
  readonly ownerId: string | null;
  readonly name: string;
  /** 내보낸 사람 (남긴 것의 이름만 보인다) */
  readonly left?: boolean;
}

/** 사람을 가진 모듈(account)이 주는 창구 */
export interface TeamPeopleDesk {
  /** 공간의 사람 모두, 들어온 차례로 (내보낸 사람도: 남긴 것의 이름이 보이게) */
  people(actor: Actor): Promise<TeamPerson[]>;
}

/**
 * 이름을 붙일 사람들. 혼자면 이름이 필요 없어 모두 null이다.
 * 같은 이름은 들어온 차례로 번호를 붙여("민수 1", "민수 2") 이름만으로 가릴 수 있게 한다
 */
export class TeamNames {
  private static readonly CUT = 40;
  private static readonly ME = new Set(['me', '나', '내']);
  private readonly labels: ReadonlyMap<string | null, string>;

  private readonly people: readonly TeamPerson[];

  constructor(
    people: readonly TeamPerson[],
    /** 부른 사람 (Actor.ownerId) */
    private readonly me: string | null,
  ) {
    // 이름은 AI가 읽는 카드 한 줄의 칸이 된다: 칸 나누는 글자와 줄바꿈을 빼고 짧게
    this.people = people.map((p) => ({
      ownerId: p.ownerId,
      left: p.left === true,
      name: p.name
        .replace(/[\s|]+/g, ' ')
        .trim()
        .slice(0, TeamNames.CUT),
    }));
    const all = this.people.map((p) => TeamNames.plain(p.name));
    this.labels = new Map(
      this.people.map((p, i) => {
        const key = all[i];
        const same = all.filter((n) => n === key).length;
        const nth = all.slice(0, i + 1).filter((n) => n === key).length;
        return [p.ownerId, same > 1 ? `${p.name} ${nth}` : p.name];
      }),
    );
  }

  /** 그 사람의 이름. 부른 사람이면 "(나)"를 붙인다. 혼자 쓰거나 모르는 사람이면 null */
  nameOf(ownerId: string | null): string | null {
    if (this.people.length < 2) return null;
    const label = this.labels.get(ownerId);
    return label === undefined ? null : ownerId === this.me ? `${label}(나)` : label;
  }

  /** 지금 팀에 있는 사람인가 (내보낸 사람 · 모르는 사람이면 false) */
  present(ownerId: string | null): boolean {
    return this.people.some((p) => p.ownerId === ownerId && !p.left);
  }

  /** 부르는 말로 사람 하나를 찾는다 ("민수", "민수 2", "me"). 없거나 여럿이면 고를 이름을 알려 준다 */
  find(said: string): TeamPerson {
    const key = TeamNames.plain(said);
    const label = (p: TeamPerson) => TeamNames.plain(this.labels.get(p.ownerId) ?? p.name);
    const mine = this.people.find((p) => p.ownerId === this.me);
    const tries: ((p: TeamPerson) => boolean)[] = [
      (p) => label(p) === key,
      (p) => p === mine && TeamNames.ME.has(key),
      (p) => TeamNames.plain(p.name) === key,
      (p) => key.length > 1 && TeamNames.plain(p.name).includes(key),
    ];
    for (const fits of tries) {
      const found = this.people.filter(fits);
      if (found.length === 1) return found[0] as TeamPerson;
      if (found.length > 1)
        throw new RuleViolation(`여럿이에요. 누구인지 골라 주세요: ${this.list(found)}`).because(
          'person_ambiguous',
        );
    }
    throw new RuleViolation(`없는 사람이에요. 있는 사람: ${this.list(this.people)}`).because(
      'person_unknown',
    );
  }

  private list(people: readonly TeamPerson[]): string {
    return people.map((p) => this.labels.get(p.ownerId) ?? p.name).join(', ');
  }

  private static plain(name: string): string {
    return name.normalize('NFC').toLowerCase().replace(/\s+/g, '');
  }
}

// 사람의 이름 (A1 2026-12-23, docs/세션.md 11장): 세션 찾기가 누가 한 일인지 보이고 사람으로 좁힌다.
// 이름은 account의 표라 account가 창구를 한 번 등록한다 (HubDevices와 같은 방향)
@Injectable()
export class TeamPeople {
  private desk: TeamPeopleDesk | null = null;

  register(desk: TeamPeopleDesk): void {
    if (this.desk) throw new Error('사람 창구는 한 곳만 등록해요');
    this.desk = desk;
  }

  async of(actor: Actor): Promise<TeamNames> {
    if (!this.desk) throw new Error('사람 창구를 등록한 모듈이 없어요');
    return new TeamNames(await this.desk.people(actor), actor.ownerId);
  }
}
