import { Injectable } from '@nestjs/common';
import type { Sql } from '../base/database';

/** 도구 설명을 가진 모듈(mcp)이 주는 두 동작. 부르는 쪽의 트랜잭션에서 돈다 */
interface ToolTextHandle {
  /** 그 도구의 콘솔 판 revision이 있는지 보고 지금 쓰는 판을 돌려준다 (기본 글이면 'base'). 없으면 RuleViolation */
  current(sql: Sql, spaceId: string, tool: string, revision: number): Promise<string>;
  /** 그 판을 쓰는 판으로 옮긴다 (관리자가 견주기를 반영할 때) */
  activate(sql: Sql, spaceId: string, tool: string, revision: number, now: Date): Promise<void>;
}

// 도구 설명 견주기 (docs/운영.md 13.6 P7 마무리): 견주기는 task에, 도구 설명(mcp.tool_texts)은 mcp에 있고 mcp가 task를 쓰므로
// task는 mcp를 가져오지 못한다. mcp가 시작할 때 두 동작을 등록하고 task의 견주기(ConfigTarget)가 부른다.
// 판을 고르고 옮기는 것뿐이다: 글을 쓰거나 지우지 않는다 (PluginApprovals와 같은 방식, platform은 누가 등록하는지 모른다)
@Injectable()
export class ToolTextTrials {
  private handle: ToolTextHandle | null = null;

  /** 도구 설명을 가진 모듈이 한 번 등록한다 */
  register(handle: ToolTextHandle): void {
    if (this.handle) throw new Error('도구 설명 견주기는 한 곳만 등록해요');
    this.handle = handle;
  }

  current(sql: Sql, spaceId: string, tool: string, revision: number): Promise<string> {
    return this.need().current(sql, spaceId, tool, revision);
  }

  activate(sql: Sql, spaceId: string, tool: string, revision: number, now: Date): Promise<void> {
    return this.need().activate(sql, spaceId, tool, revision, now);
  }

  private need(): ToolTextHandle {
    if (!this.handle) throw new Error('도구 설명 견주기를 등록한 모듈이 없어요');
    return this.handle;
  }
}
