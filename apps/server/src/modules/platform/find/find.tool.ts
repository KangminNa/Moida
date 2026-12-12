import { Injectable } from '@nestjs/common';
import { Actor } from '../base/actor';
import { BaseTool } from '../base/base-tool';
import { FindInput } from './find.input';
import { FindQuery } from './find.query';
import type { FindView } from './find.view';

/** find { q, kind? }: 파일 · 대화 · 결과물 · 스크랩 · 작업 결과물에서 글자로 찾기 (작업 토큰만, 설명은 platform.tools.ko.json) */
@Injectable()
export class FindTool extends BaseTool {
  readonly name = 'find';
  readonly scope = Actor.AGENT;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: {
      q: { type: 'string', minLength: 1, maxLength: FindInput.QUERY_MAX },
      kind: { type: 'string', enum: ['file', 'chat', 'output', 'scrap', 'room_item'] },
    },
    required: ['q'],
  };

  constructor(private readonly finder: FindQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<FindView> {
    return this.finder.find(actor, FindInput.from(raw));
  }
}
