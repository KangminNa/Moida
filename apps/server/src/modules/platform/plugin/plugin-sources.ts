import { Injectable } from '@nestjs/common';
import type { Actor } from '../base/actor';
import type { Sql } from '../base/database';

/** 기능 패키지가 남기는 출처 하나: 검색어(query) 또는 읽은 페이지(page) */
export type PluginSource =
  | { kind: 'query'; query: string }
  | { kind: 'page'; url: string; title?: string | null; asked?: string | null };

/** 등록하는 쪽이 주는 기록: 부르는 쪽의 연결에서, 그 공간 · 작업 · 출처를 남긴다 */
type Recorder = (
  sql: Sql,
  spaceId: string,
  taskId: string,
  via: string,
  source: PluginSource,
) => Promise<void>;

// 출처 장부에 남기기 (플러그인 API 0.25, Moida 2 찾기 F2): 기능 패키지(browser-tabs의 읽은 페이지, 2026-12-05까지는 web-search의 검색어도)가
// 에이전트의 작업 토큰으로 불린 동작에서 work.noteSource로 남긴다. 장부를 가진 모듈(task)이 시작할 때 기록을 등록하고,
// platform은 누가 등록하는지 모른다 (PluginApprovals와 같은 방식). 작업 토큰이 아닌 부름(관리자 · 러너 기기)은 남기지 않는다
@Injectable()
export class PluginSources {
  private recorder: Recorder | null = null;

  /** 장부를 가진 모듈이 한 번 등록한다 */
  register(recorder: Recorder): void {
    if (this.recorder) throw new Error('출처 장부는 한 곳만 등록해요');
    this.recorder = recorder;
  }

  /** 에이전트가 지금 하는 일에 출처 하나를 남긴다. 작업 토큰이 아니면 아무것도 하지 않는다 */
  async note(sql: Sql, actor: Actor, via: string, source: PluginSource): Promise<void> {
    const taskId = actor.runTask();
    if (taskId === null || actor.spaceId === null || !this.recorder) return;
    await this.recorder(sql, actor.spaceId, taskId, via, source);
  }
}
