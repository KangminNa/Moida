import type { MembersAdminView } from '../../../server/src/modules/account/member/member.view';
import type { TermsNowView } from '../../../server/src/modules/account/terms/terms.view';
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
  CollectListView,
  RequestedView,
  TopicListView,
} from '../../../server/src/modules/search/collect/collect.view';
import type { FeedListView, FeedRunView } from '../../../server/src/modules/search/feed/feed.view';
import type {
  GoldenListView,
  GoldenView,
} from '../../../server/src/modules/search/golden/golden.view';
import type {
  JudgedKeysView,
  JudgedKeyView,
} from '../../../server/src/modules/search/judgment/judgment.view';
import type {
  IssueDetailView,
  IssueListView,
} from '../../../server/src/modules/search/letter/letter.view';
import type { LoopBoardView } from '../../../server/src/modules/search/loop/loop.view';
import type {
  ArticleView,
  ReaderMeView,
  SearchPlanView,
  SearchResultView,
} from '../../../server/src/modules/search/query/search.view';
import type { QuotaView } from '../../../server/src/modules/search/quota/quota.view';
import type {
  RuleListView,
  RuleView,
  WeightsListView,
} from '../../../server/src/modules/search/rule/rule.view';
import type {
  SubscriptionListView,
  SubscriptionView,
  UnsubscribeView,
} from '../../../server/src/modules/search/subscription/subscription.view';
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
export type ReadersAdmin = ReturnType<MembersAdminView['toJSON']>;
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
export type Subscription = ReturnType<SubscriptionView['toJSON']>;
export type SubscriptionList = ReturnType<SubscriptionListView['toJSON']>;
export type Unsubscribe = ReturnType<UnsubscribeView['toJSON']>;
export type Requested = ReturnType<RequestedView['toJSON']>;
export type IssueList = ReturnType<IssueListView['toJSON']>;
export type Issue = IssueList['items'][number];
export type IssueDetail = ReturnType<IssueDetailView['toJSON']>;
export type CollectList = ReturnType<CollectListView['toJSON']>;
export type Collect = CollectList['items'][number];
export type TopicList = ReturnType<TopicListView['toJSON']>;
export type Topic = TopicList['items'][number];

export type FeedList = ReturnType<FeedListView['toJSON']>;
export type Feed = FeedList['items'][number];
export type FeedRun = ReturnType<FeedRunView['toJSON']>;
