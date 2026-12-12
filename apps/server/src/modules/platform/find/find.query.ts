import { Injectable } from '@nestjs/common';
import { type Actor, AgentActor } from '../base/actor';
import { BaseQuery } from '../base/base-query';
import { FindInput } from './find.input';
import { type FindHit, FindView } from './find.view';

/** 등록된 찾기 하나: 그 찾기가 돌려주는 종류들과 찾기 */
class FindSource {
  constructor(
    readonly kinds: readonly string[],
    readonly find: (actor: Actor, input: FindInput) => Promise<readonly FindHit[]>,
  ) {}
}

// 찾기 (2026-12-12, 사용자 "모든걸 모다에서 검색하고 정리"): 파일 · 대화 · 결과물 · 스크랩 · 작업 결과물을 한 번에.
// platform은 다른 모듈의 표를 모르므로 내용을 가진 모듈이 onModuleInit에서 자기 찾기를 등록한다 (LibraryQuery와 같은 방식).
//
//   find.register(['file'], (actor, input) => this.drive.found(actor, input));
//
// 모듈의 찾기는 FindQuery.spaceOf(actor)로 공간을 받고, 종류마다 최근 것부터 FindInput.PER_KIND개를 돌려준다.
// 표에 사본을 두지 않는다 (색인 없이 글자 포함으로 찾는다: 한 사람의 서버라 줄 수가 작다, 느려지면 pg_bigm 색인을 더한다)
@Injectable()
export class FindQuery extends BaseQuery {
  private readonly sources: FindSource[] = [];

  register(
    kinds: readonly string[],
    find: (actor: Actor, input: FindInput) => Promise<readonly FindHit[]>,
  ): void {
    const taken = kinds.filter((k) => this.sources.some((s) => s.kinds.includes(k)));
    if (taken.length > 0) throw new Error(`이미 등록된 찾기 종류예요: ${taken.join(', ')}`);
    this.sources.push(new FindSource(kinds, find));
  }

  /**
   * 찾는 사람의 공간: 주인(콘솔), 작업 토큰의 에이전트(MCP find, 좁힌 범위의 일은 도구 목록에서 빠진다).
   * 기기 · 방문자 · 바깥 연결 키는 403 (비공개가 섞인다)
   */
  static spaceOf(actor: Actor): string {
    if (actor instanceof AgentActor) return AgentActor.require(actor).spaceId;
    actor.assertOwner();
    return actor.requireSpace();
  }

  async find(actor: Actor, input: FindInput): Promise<FindView> {
    FindQuery.spaceOf(actor);
    const wanted = this.sources.filter((s) => s.kinds.some((k) => input.wants(k)));
    const found = await Promise.all(wanted.map((s) => s.find(actor, input)));
    return new FindView(
      input.q,
      found.flat().filter((h) => input.wants(h.kind)),
    );
  }
}
