import { Injectable } from '@nestjs/common';
import {
  type Actor,
  AgentLogins,
  BaseService,
  Conflict,
  Database,
  NotFound,
  RuleViolation,
} from '../../platform';
import { PenpotGateway, type PenpotPerson } from './penpot.gateway';
import type { PenpotPersonInput } from './penpot.input';
import { PenpotQuery } from './penpot.query';
import { PenpotInviteView, PenpotPeopleView } from './penpot.view';

/** 디자인 작업의 Penpot 팀과 관리자 토큰 (PenpotQuery.team) */
interface PenpotTeam {
  readonly token: string;
  readonly teamId: string;
}

// Penpot 사람 칸의 쓰기 (docs/작업장.md 20장, 2026-12-09): 회원 대신 관리자가 디자인 작업의 Penpot 팀에 사람을 직접 둔다.
// 원본은 Penpot이다: Moida는 사람 줄을 적지 않고 Penpot을 바꾼다 (DB 쓰기 없음, 호출은 트랜잭션 밖). 읽기는 PenpotQuery.people.
// 사람은 Penpot 자체 계정으로 들어온다. Moda 에이전트와 팀 주인(관리자 토큰의 계정)은 바꾸지 못한다 (422 penpot_fixed)
@Injectable()
export class PenpotPeopleService extends BaseService {
  constructor(
    db: Database,
    private readonly penpot: PenpotGateway,
    private readonly query: PenpotQuery,
  ) {
    super(db);
  }

  /** 초대하고 받기 링크를 돌려준다 (같은 주소의 초대는 Penpot이 새로 만든다). 이미 멤버면 409 penpot_member */
  async invite(actor: Actor, roomId: string, req: PenpotPersonInput): Promise<PenpotInviteView> {
    actor.assertOwner();
    const team = await this.query.team(actor, roomId, true);
    const people = await this.penpot.people(team.token, team.teamId);
    if (people.some((p) => p.email === req.email && p.profileId !== null))
      throw new Conflict('이미 팀에 있는 사람이에요').because('penpot_member');
    const invite = await this.penpot.invite(team.token, team.teamId, req.email, req.role);
    return new PenpotInviteView(req.email, req.role, this.penpot.acceptUrl(invite));
  }

  /** 멤버 · 초대의 역할 바꾸기 */
  async setRole(actor: Actor, roomId: string, req: PenpotPersonInput): Promise<PenpotPeopleView> {
    actor.assertOwner();
    const team = await this.query.team(actor, roomId, true);
    const person = await this.person(team, req.email);
    if (person.role !== req.role)
      await this.penpot.setRole(team.token, team.teamId, person, req.role);
    return this.view(team);
  }

  /** 팀에서 빼기 · 초대 거두기 */
  async remove(actor: Actor, roomId: string, email: string): Promise<PenpotPeopleView> {
    actor.assertOwner();
    const team = await this.query.team(actor, roomId, false);
    await this.penpot.remove(team.token, team.teamId, await this.person(team, email));
    return this.view(team);
  }

  /** 바꿀 수 있는 사람 하나 (멤버가 먼저). 없으면 404, Moda · 팀 주인은 422 penpot_fixed */
  private async person(team: PenpotTeam, email: string): Promise<PenpotPerson> {
    const people = await this.penpot.people(team.token, team.teamId);
    const person =
      people.find((p) => p.email === email && p.profileId !== null) ??
      people.find((p) => p.email === email);
    if (!person) throw new NotFound('팀에 없는 사람이에요');
    if (person.email === AgentLogins.MODA_EMAIL || person.role === 'owner')
      throw new RuleViolation('Moda 에이전트와 팀 주인은 바꾸지 못해요').because('penpot_fixed');
    return person;
  }

  private async view(team: PenpotTeam): Promise<PenpotPeopleView> {
    const people = await this.penpot.people(team.token, team.teamId);
    return new PenpotPeopleView(people, AgentLogins.MODA_EMAIL);
  }
}
