import { Injectable } from '@nestjs/common';
import type { Actor } from '../base/actor';
import type { Sql } from '../base/database';

/** 에이전트의 일이 가리키는 프로젝트와 거기 이은 저장소 (플러그인 API 0.35) */
export interface ProjectHere {
  projectId: string;
  /** 이은 저장소(코드 패키지의 저장소 id). 없으면 null */
  repoId: string | null;
}

/** 잇기의 결과: 새로 이음(바꿈 포함) · 이미 같은 저장소 · 다른 저장소가 이어져 있어 두었다 */
export type ProjectLinked = 'linked' | 'same' | 'taken';

/** 저장소의 프로젝트와 방금 만들었는가 */
export interface ProjectOpened {
  readonly projectId: string;
  readonly created: boolean;
}

/** 프로젝트를 가진 모듈(task)이 주는 창구 */
export interface ProjectRepoDesk {
  /** 부른 사람(작업 토큰)의 일이 가리키는 프로젝트. 작업 토큰이 아니거나 프로젝트가 없으면 null */
  here(actor: Actor): Promise<ProjectHere | null>;
  /**
   * 부르는 쪽의 트랜잭션에서 프로젝트에 저장소를 잇는다. 비었으면 잇고, 같으면 그대로,
   * 다르면 replace(사람이 승인한 바꾸기)일 때만 바꾼다 (원칙 3). 이으면 관리자에게 기록 알림 한 줄
   */
  link(
    sql: Sql,
    spaceId: string,
    projectId: string,
    repoId: string,
    replace: boolean,
  ): Promise<ProjectLinked>;
  /**
   * 부르는 쪽의 트랜잭션에서 그 저장소의 프로젝트를 연다 (플러그인 API 0.43). 보관하지 않은 것이 이미 있으면 그것.
   * 사람이 바로 시킨 것이라 알림은 남기지 않는다
   */
  open(sql: Sql, spaceId: string, name: string, repoId: string): Promise<ProjectOpened>;
}

// 프로젝트에 저장소 잇기 (플러그인 API 0.35, 2026-12-07 GitHub 연결을 대화로, docs/코드작업.md 9h):
// code-github가 Moda의 대화에서 저장소를 찾거나 만들면 그 대화의 프로젝트에 잇는다. 패키지는 코어 표(task.projects)에
// 쓰지 못하므로 프로젝트를 가진 모듈이 창구를 한 번 등록하고, 패키지는 work.projectHere · work.linkProjectRepo로 부른다
// (uses의 project:repo). platform은 프로젝트가 무엇인지 모른다 (PluginApprovals와 같은 방식)
@Injectable()
export class ProjectRepos {
  private desk: ProjectRepoDesk | null = null;

  /** 프로젝트를 가진 모듈이 한 번 등록한다 */
  register(desk: ProjectRepoDesk): void {
    if (this.desk) throw new Error('프로젝트 저장소 창구는 한 곳만 등록해요');
    this.desk = desk;
  }

  here(actor: Actor): Promise<ProjectHere | null> {
    return this.open().here(actor);
  }

  link(
    sql: Sql,
    spaceId: string,
    projectId: string,
    repoId: string,
    replace: boolean,
  ): Promise<ProjectLinked> {
    return this.open().link(sql, spaceId, projectId, repoId, replace);
  }

  openProject(sql: Sql, spaceId: string, name: string, repoId: string): Promise<ProjectOpened> {
    return this.open().open(sql, spaceId, name, repoId);
  }

  private open(): ProjectRepoDesk {
    if (!this.desk) throw new Error('프로젝트 저장소 창구를 등록한 모듈이 없어요');
    return this.desk;
  }
}
