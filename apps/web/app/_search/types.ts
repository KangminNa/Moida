import type {
  ArticleListView,
  WriteListView,
  WriteView,
} from '../../../server/src/modules/search/article/article.view';
import type {
  CardPageView,
  CardReceiptView,
  CardView,
} from '../../../server/src/modules/search/card/card.view';
import type {
  GoldenListView,
  GoldenView,
} from '../../../server/src/modules/search/golden/golden.view';
import type {
  JudgedKeysView,
  JudgedKeyView,
} from '../../../server/src/modules/search/judgment/judgment.view';
import type { LoopBoardView } from '../../../server/src/modules/search/loop/loop.view';
import type {
  ArticleView,
  ReaderMeView,
  SearchPlanView,
  SearchResultView,
} from '../../../server/src/modules/search/query/search.view';
import type { QuotaView } from '../../../server/src/modules/search/quota/quota.view';
import type { ReadersAdminView } from '../../../server/src/modules/search/reader/reader.view';
import type {
  RuleListView,
  RuleView,
  WeightsListView,
} from '../../../server/src/modules/search/rule/rule.view';
import type { TermsNowView } from '../../../server/src/modules/search/terms/terms.view';
import type { TrialListView, TrialView } from '../../../server/src/modules/search/trial/trial.view';

// 검색 화면의 응답 타입: 서버 view에서 가져온다 (손으로 적지 않는다)
export type Card = ReturnType<CardView['toJSON']>;
export type CardPage = ReturnType<CardPageView['toJSON']>;
export type CardReceipt = ReturnType<CardReceiptView['toJSON']>;
export type SearchPlan = ReturnType<SearchPlanView['toJSON']>;
export type Rule = ReturnType<RuleView['toJSON']>;
export type RuleList = ReturnType<RuleListView['toJSON']>;
export type WeightsList = ReturnType<WeightsListView['toJSON']>;
export type SearchResult = ReturnType<SearchResultView['toJSON']>;
export type Article = ReturnType<ArticleView['toJSON']>;
export type ArticleList = ReturnType<ArticleListView['toJSON']>;
export type Write = ReturnType<WriteView['toJSON']>;
export type WriteList = ReturnType<WriteListView['toJSON']>;
export type ReaderMe = ReturnType<ReaderMeView['toJSON']>;
export type ReadersAdmin = ReturnType<ReadersAdminView['toJSON']>;
export type TermsNow = ReturnType<TermsNowView['toJSON']>;
export type Quota = ReturnType<QuotaView['toJSON']>;
export type LoopBoard = ReturnType<LoopBoardView['toJSON']>;
export type LoopRun = LoopBoard['runs'][number];
export type Trial = ReturnType<TrialView['toJSON']>;
export type TrialList = ReturnType<TrialListView['toJSON']>;
export type Golden = ReturnType<GoldenView['toJSON']>;
export type GoldenList = ReturnType<GoldenListView['toJSON']>;
export type JudgedKeys = ReturnType<JudgedKeysView['toJSON']>;
export type JudgedKey = ReturnType<JudgedKeyView['toJSON']>;
