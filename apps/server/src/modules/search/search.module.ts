import { Module, type OnModuleInit } from '@nestjs/common';
import { CoreWorkers, EventCatalog, SecretRotation } from '../platform';
import { ArticleController, WriteController } from './article/article.api';
import { ArticleQuery } from './article/article.query';
import { ArticleService } from './article/article.service';
import { SaveArticleTool, SearchPopulationTool } from './article/article.tool';
import { CardController } from './card/card.api';
import { CardQuery } from './card/card.query';
import { CardService } from './card/card.service';
import { SaveCardTool } from './card/card.tool';
import { CollectController, RequestController } from './collect/collect.api';
import { SearchCollectJob } from './collect/collect.job';
import { CollectQuery } from './collect/collect.query';
import { CollectService } from './collect/collect.service';
import { FinishCollectTool, SearchCollectBriefTool } from './collect/collect.tool';
import { RequestService } from './collect/request.service';
import { FeedController } from './feed/feed.api';
import { FeedGateway } from './feed/feed.gateway';
import { SearchFeedJob } from './feed/feed.job';
import { FeedQuery } from './feed/feed.query';
import { FeedService } from './feed/feed.service';
import { GoldenController } from './golden/golden.api';
import { GoldenQuery } from './golden/golden.query';
import { GoldenService } from './golden/golden.service';
import { ProposeGoldenTool } from './golden/golden.tool';
import { JudgmentController } from './judgment/judgment.api';
import { JudgmentQuery } from './judgment/judgment.query';
import { JudgmentService } from './judgment/judgment.service';
import { SaveJudgmentsTool } from './judgment/judgment.tool';
import { DeliveryService } from './letter/delivery.service';
import { LetterController } from './letter/letter.api';
import { SearchLetterJob } from './letter/letter.job';
import { LetterQuery } from './letter/letter.query';
import { LetterService } from './letter/letter.service';
import { LoopController } from './loop/loop.api';
import { SearchLoopJob } from './loop/loop.job';
import { LoopQuery } from './loop/loop.query';
import { LoopService } from './loop/loop.service';
import { SearchJudgeBatchTool, SearchTuneBatchTool } from './loop/loop.tool';
import { ClickService } from './query/click.service';
import { SearchController, SearchGoController } from './query/search.api';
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
import events from './search.events.json';
import { SearchNotices } from './search-notices';
import { SearchTools } from './search-tools';
import { SubscriptionController, UnsubscribeController } from './subscription/subscription.api';
import { SubscriptionQuery } from './subscription/subscription.query';
import { SubscriptionService } from './subscription/subscription.service';
import { UnsubscribeQuery } from './subscription/unsubscribe.query';
import { TermsController } from './terms/terms.api';
import { TermsQuery } from './terms/terms.query';
import { TermsService } from './terms/terms.service';
import { SearchBench } from './trial/search-bench.query';
import { TrialController } from './trial/trial.api';
import { TrialQuery } from './trial/trial.query';
import { TrialService } from './trial/trial.service';
import { ProposeSearchTrialTool } from './trial/trial.tool';

// 검색 (Moida 3, docs/검색.md 13장 · 13b · 13c · 13d · 13e): 카드 · 규칙 · 가중치 판 · 검색 흐름 · 가입 · 약관 · 횟수 · 글 일 · 글 ·
// 발전 루프 · 구독 메일(SearchLetterJob) · 요청 글 · 매일 칸 수집(SearchCollectJob).
// 서버 본체에서 AI 없이 질문 → 모집단 → 캐시 글까지 (원칙 6). 글은 Moda 에이전트가 MCP로 쓴다.
// API 수집(S6, SearchFeedJob): 주제 칸마다 공공데이터 API를 매일 03시에 불러 카드로 (AI 없음).
// 발전 루프(S4): 판정 일 · 제안 일은 AI, 견주기 · 시범 · 세기는 서버(SearchLoopJob), 반영은 관리자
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
    ClickService,
    JudgmentQuery,
    JudgmentService,
    SaveJudgmentsTool,
    GoldenQuery,
    GoldenService,
    ProposeGoldenTool,
    LoopQuery,
    LoopService,
    SearchJudgeBatchTool,
    SearchTuneBatchTool,
    SearchLoopJob,
    SearchBench,
    TrialQuery,
    TrialService,
    ProposeSearchTrialTool,
    SearchNotices,
    SubscriptionQuery,
    SubscriptionService,
    UnsubscribeQuery,
    LetterQuery,
    LetterService,
    DeliveryService,
    SearchLetterJob,
    CollectQuery,
    CollectService,
    RequestService,
    SearchCollectBriefTool,
    FinishCollectTool,
    SearchCollectJob,
    FeedGateway,
    FeedQuery,
    FeedService,
    SearchFeedJob,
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
    SearchGoController,
    JudgmentController,
    GoldenController,
    TrialController,
    LoopController,
    UnsubscribeController,
    SubscriptionController,
    LetterController,
    RequestController,
    CollectController,
    FeedController,
  ],
  exports: [SearchTools],
})
export class SearchModule implements OnModuleInit {
  constructor(
    private readonly workers: CoreWorkers,
    private readonly loop: SearchLoopJob,
    private readonly letters: SearchLetterJob,
    private readonly collects: SearchCollectJob,
    private readonly feedJob: SearchFeedJob,
    private readonly feeds: FeedService,
    private readonly rotation: SecretRotation,
  ) {}

  onModuleInit(): void {
    EventCatalog.define('search', events);
    this.workers.every(this.loop, SearchLoopJob.EVERY_MS);
    this.workers.every(this.letters, SearchLetterJob.EVERY_MS);
    this.workers.every(this.collects, SearchCollectJob.EVERY_MS);
    this.workers.every(this.feedJob, SearchFeedJob.EVERY_MS);
    this.rotation.register('search.feeds', (actor) => this.feeds.resealKeys(actor));
  }
}
