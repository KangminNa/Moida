import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import type { ProjectOfferedView } from './chat-update.view';
import { ProjectOfferInput } from './project-offer.input';
import { ProjectOfferService } from './project-offer.service';
import { TurnProjectOffer } from './turn-project-offer.policy';

// 프로젝트로 열기 제안 MCP 도구 (2026-12-09). 글은 task.tools.ko.json에.

/** project_offer: 대표가 프로젝트 없는 대화에 "프로젝트로 열까요?" 카드를 내고 회차를 끝낸다. 여는 것은 관리자 */
@Injectable()
export class ProjectOfferTool extends BaseTool {
  readonly name = 'project_offer';
  readonly scope = Actor.AGENT;
  readonly readOnly = false;
  readonly inputSchema = {
    properties: {
      summary: { type: 'string', maxLength: TurnProjectOffer.SUMMARY_MAX },
      lanes: {
        type: 'array',
        minItems: 1,
        maxItems: TurnProjectOffer.KINDS.length,
        items: {
          type: 'object',
          properties: {
            kind: { type: 'string', enum: [...TurnProjectOffer.KINDS] },
            note: { type: 'string', maxLength: TurnProjectOffer.NOTE_MAX },
          },
          required: ['kind'],
        },
      },
    },
    required: ['summary', 'lanes'],
  };

  constructor(private readonly offers: ProjectOfferService) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ProjectOfferedView> {
    return this.offers.offer(actor, ProjectOfferInput.from(raw));
  }
}
