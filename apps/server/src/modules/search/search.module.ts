import { Module } from '@nestjs/common';
import { ArticleController, WriteController } from './article/article.api';
import { ArticleQuery } from './article/article.query';
import { ArticleService } from './article/article.service';
import { SaveArticleTool, SearchPopulationTool } from './article/article.tool';
import { CardController } from './card/card.api';
import { CardQuery } from './card/card.query';
import { CardService } from './card/card.service';
import { SaveCardTool } from './card/card.tool';
import { SearchController } from './query/search.api';
import { SearchQuery } from './query/search.query';
import { SearchService } from './query/search.service';
import { SearchCardsTool } from './query/search.tool';
import { QuotaController } from './quota/quota.api';
import { QuotaQuery } from './quota/quota.query';
import { QuotaService } from './quota/quota.service';
import { ReaderController } from './reader/reader.api';
import { ReaderGuard } from './reader/reader.guard';
import { ReaderQuery } from './reader/reader.query';
import { ReaderService } from './reader/reader.service';
import { RuleController } from './rule/rule.api';
import { RuleQuery } from './rule/rule.query';
import { RuleService } from './rule/rule.service';
import { SearchTools } from './search-tools';
import { TermsController } from './terms/terms.api';
import { TermsQuery } from './terms/terms.query';
import { TermsService } from './terms/terms.service';

// 검색 (Moida 3, docs/검색.md 13장 · 13b): 카드 · 규칙 · 가중치 판 · 검색 흐름 · 가입 · 약관 · 횟수 · 글 일 · 글.
// 서버 본체에서 AI 없이 질문 → 모집단 → 캐시 글까지 (원칙 6). 글은 Moda 에이전트가 MCP로 쓴다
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
    QuotaQuery,
    QuotaService,
    ArticleQuery,
    ArticleService,
    SearchPopulationTool,
    SaveArticleTool,
    ReaderGuard,
    ReaderQuery,
    ReaderService,
    TermsQuery,
    TermsService,
  ],
  controllers: [
    CardController,
    RuleController,
    SearchController,
    QuotaController,
    ReaderController,
    TermsController,
    ArticleController,
    WriteController,
  ],
  exports: [SearchTools],
})
export class SearchModule {}
