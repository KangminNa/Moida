import { Injectable } from '@nestjs/common';
import type { Sql } from '../base/database';

/** 프로젝트 화면에 보이는 자동화 한 줄. 모듈이 자기 반복 작업을 이 모양으로 알린다 */
export interface ProjectAutomation {
  /** 모듈 안에서 겹치지 않는 열쇠 (search.collect …) */
  readonly key: string;
  readonly title: string;
  /** 언제 도는지 한 줄 (예: 매일 04~06시) */
  readonly when: string;
  readonly enabled: boolean;
  readonly lastRunAt: Date | null;
  /** 콘솔에서 그 자동화를 고치는 화면 */
  readonly href: string;
}

/** 자동화를 가진 모듈이 주는 길. 부르는 쪽의 트랜잭션 · 연결에서 돈다 */
interface AutomationSource {
  list(sql: Sql, spaceId: string): Promise<ProjectAutomation[]>;
}

// 모듈의 반복 작업을 프로젝트 화면의 자동화로 (C-D6, docs/작업장.md 17장): 뉴스레터의 수집 · 회차 · 판정 · 제안은 search 안에서 돌고,
// 프로젝트를 가진 task는 search를 가져오지 않고 이 길로 읽는다. 모듈이 시작할 때 프로젝트 종류마다 한 번 등록한다 (Publishers와 같은 방식)
@Injectable()
export class ProjectAutomations {
  private readonly sources = new Map<string, AutomationSource>();

  /** 프로젝트 종류(newsletter …)마다 한 모듈 */
  register(projectKind: string, source: AutomationSource): void {
    if (this.sources.has(projectKind))
      throw new Error(`이미 등록한 프로젝트 자동화예요: ${projectKind}`);
    this.sources.set(projectKind, source);
  }

  /** 그 종류의 프로젝트에 걸린 모듈 자동화 (등록한 모듈이 없으면 없음) */
  list(sql: Sql, projectKind: string, spaceId: string): Promise<ProjectAutomation[]> {
    const source = this.sources.get(projectKind);
    return source ? source.list(sql, spaceId) : Promise.resolve([]);
  }
}
