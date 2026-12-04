import { Module } from '@nestjs/common';
import { CardController } from './card/card.api';
import { CardQuery } from './card/card.query';
import { CardService } from './card/card.service';
import { SaveCardTool } from './card/card.tool';
import { SearchController } from './query/search.api';
import { SearchQuery } from './query/search.query';
import { SearchService } from './query/search.service';
import { SearchCardsTool } from './query/search.tool';
import { RuleController } from './rule/rule.api';
import { RuleQuery } from './rule/rule.query';
import { RuleService } from './rule/rule.service';
import { SearchTools } from './search-tools';

// 검색 (Moida 3, docs/검색.md 13장): 카드 · 규칙 · 가중치 판 · 검색 흐름. 서버 본체에서 AI 없이 질문 → 모집단까지 (원칙 6)
@Module({
  providers: [
    CardQuery,
    CardService,
    SaveCardTool,
    RuleQuery,
    RuleService,
    SearchQuery,
    SearchService,
    SearchCardsTool,
    SearchTools,
  ],
  controllers: [CardController, RuleController, SearchController],
  exports: [SearchTools],
})
export class SearchModule {}
