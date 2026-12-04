import { Injectable } from '@nestjs/common';
import type { BaseTool, ToolTextBody } from '../platform';
import { SaveArticleTool, SearchPopulationTool } from './article/article.tool';
import { SaveCardTool } from './card/card.tool';
import { FinishCollectTool, SearchCollectBriefTool } from './collect/collect.tool';
import { ProposeGoldenTool } from './golden/golden.tool';
import { SaveJudgmentsTool } from './judgment/judgment.tool';
import { SearchJudgeBatchTool, SearchTuneBatchTool } from './loop/loop.tool';
import { SearchCardsTool } from './query/search.tool';
import texts from './search.tools.ko.json';
import { ProposeSearchTrialTool } from './trial/trial.tool';

// search가 AI에게 여는 MCP 도구 목록 (docs/검색.md 13.3). 새 도구는 여기에만 더한다 (mcp 모듈은 모으기만 한다)
@Injectable()
export class SearchTools {
  readonly tools: readonly BaseTool[];
  /** 도구의 설명 · 칸 설명 (AI가 읽는 글) */
  readonly texts: Readonly<Record<string, ToolTextBody>> = texts;

  constructor(
    save: SaveCardTool,
    search: SearchCardsTool,
    population: SearchPopulationTool,
    article: SaveArticleTool,
    judgeBatch: SearchJudgeBatchTool,
    judgments: SaveJudgmentsTool,
    tuneBatch: SearchTuneBatchTool,
    trial: ProposeSearchTrialTool,
    golden: ProposeGoldenTool,
    collectBrief: SearchCollectBriefTool,
    finishCollect: FinishCollectTool,
  ) {
    this.tools = [
      save,
      search,
      population,
      article,
      judgeBatch,
      judgments,
      tuneBatch,
      trial,
      golden,
      collectBrief,
      finishCollect,
    ];
  }
}
