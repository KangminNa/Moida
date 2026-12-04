import type {
  CardPageView,
  CardReceiptView,
  CardView,
} from '../../../server/src/modules/search/card/card.view';
import type { SearchPlanView } from '../../../server/src/modules/search/query/search.view';
import type {
  RuleListView,
  RuleView,
  WeightsListView,
} from '../../../server/src/modules/search/rule/rule.view';

// 검색 화면의 응답 타입: 서버 view에서 가져온다 (손으로 적지 않는다)
export type Card = ReturnType<CardView['toJSON']>;
export type CardPage = ReturnType<CardPageView['toJSON']>;
export type CardReceipt = ReturnType<CardReceiptView['toJSON']>;
export type SearchPlan = ReturnType<SearchPlanView['toJSON']>;
export type Rule = ReturnType<RuleView['toJSON']>;
export type RuleList = ReturnType<RuleListView['toJSON']>;
export type WeightsList = ReturnType<WeightsListView['toJSON']>;
