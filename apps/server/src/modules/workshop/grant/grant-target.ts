import { RuleViolation } from '../../platform';

// 참여 · 참여 링크의 대상: 프로젝트 하나 또는 작업 하나 (둘 중 하나, DB CHECK도 막는다)
export class GrantTarget {
  private constructor(
    readonly projectId: string | null,
    readonly roomId: string | null,
  ) {}

  static of(projectId: string | null, roomId: string | null): GrantTarget {
    if ((projectId === null) === (roomId === null))
      throw new RuleViolation('프로젝트나 작업 중 하나만 골라 주세요').because('grant_target');
    return new GrantTarget(projectId, roomId);
  }
}
