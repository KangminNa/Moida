import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { CreateWebFindInput, WebFindResultInput } from './web-find.input';
import { WebFindService } from './web-find.service';
import type { WebFindToolView } from './web-find.view';

// 찾기 일의 결과 (2026-12-12). 설명 · 칸 설명은 task.tools.ko.json에. 모양을 바꾸면 스킬 moida-find도 함께 고친다
const text = (maxLength: number) => ({ type: 'string', maxLength });
const url = text(WebFindResultInput.URL_MAX);

/** web_find_result: 조건 · 요약 · 카드 · 뺀 것 · 읽은 곳 · 조건 풀기 제안. done이 false면 중간 결과 */
@Injectable()
export class WebFindResultTool extends BaseTool {
  readonly name = 'web_find_result';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      web_find_id: { type: 'string', format: 'uuid' },
      conditions: {
        type: 'array',
        maxItems: CreateWebFindInput.CONDITIONS_MAX,
        items: {
          type: 'object',
          properties: {
            text: text(CreateWebFindInput.CONDITION_MAX),
            must: { type: 'boolean' },
            assumed: { type: 'boolean' },
          },
          required: ['text'],
        },
      },
      summary: text(600),
      cards: {
        type: 'array',
        maxItems: WebFindResultInput.CARDS_MAX,
        items: {
          type: 'object',
          properties: {
            title: text(120),
            source: text(40),
            url,
            facts: {
              type: 'array',
              maxItems: WebFindResultInput.FACTS_MAX,
              items: {
                type: 'object',
                properties: { label: text(20), value: text(60) },
                required: ['label', 'value'],
              },
            },
            why: text(200),
            read_id: { type: 'string', format: 'uuid' },
            verified: { type: 'string', enum: [...WebFindResultInput.VERIFIED] },
          },
          required: ['title', 'source', 'url', 'why', 'verified'],
        },
      },
      dropped: {
        type: 'array',
        maxItems: WebFindResultInput.DROPPED_MAX,
        items: {
          type: 'object',
          properties: { title: text(120), url, reason: text(120) },
          required: ['title', 'url', 'reason'],
        },
      },
      sources: {
        type: 'array',
        maxItems: WebFindResultInput.SOURCES_MAX,
        items: {
          type: 'object',
          properties: {
            name: text(40),
            read: { type: 'integer', minimum: 0, maximum: 100 },
            blocked: { type: 'boolean' },
            login_url: url,
          },
          required: ['name'],
        },
      },
      relax: {
        type: 'array',
        maxItems: WebFindResultInput.RELAX_MAX,
        items: text(CreateWebFindInput.Q_MAX),
      },
      offer_project: text(200),
      done: { type: 'boolean' },
    },
    required: ['web_find_id', 'done'],
  };

  constructor(private readonly service: WebFindService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<WebFindToolView> {
    return this.service.report(actor, WebFindResultInput.fromTool(raw));
  }
}
