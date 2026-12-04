import { Injectable, type OnModuleInit } from '@nestjs/common';
import { NoticeCatalog, NoticeKind } from '../platform';
import { Rule } from './rule/rule';
import { Trial } from './trial/trial';

// search가 알리는 것 (docs/검색.md 13c). 어디로 · 언제 보낼지는 platform이 정한다.
//   견주기 통과(즉시): 견주기 · 시범을 지나 반영을 기다린다. 관리자가 반영 · 버리기 전까지 한 줄
//   AI 규칙 내림(묶어서): 해로움이 쌓여 서버가 AI가 쓴 규칙을 내렸다
@Injectable()
export class SearchNotices implements OnModuleInit {
  static readonly TRIAL_WON = Trial.WON;
  static readonly RULE_RETIRED = Rule.RETIRED;
  private static readonly LINK = '/admin/search/loop';

  constructor(private readonly catalog: NoticeCatalog) {}

  onModuleInit(): void {
    this.catalog.define(
      new NoticeKind(SearchNotices.TRIAL_WON, '검색 견주기 통과', NoticeKind.IMMEDIATE).from(
        [Trial.WON],
        (e) => ({
          title: '반영을 기다리는 검색 견주기',
          body: String(e.data.why ?? '').slice(0, 200),
          link: SearchNotices.LINK,
          group_key: `search-trial:${String(e.data.trialId)}`,
          data: { trialId: e.data.trialId },
        }),
      ),
    );
    this.catalog.define(
      new NoticeKind(SearchNotices.RULE_RETIRED, '검색 AI 규칙 내림', NoticeKind.DIGEST).from(
        [Rule.RETIRED],
        (e) => ({
          title: '해로운 AI 규칙을 내렸어요',
          body: `${String(e.data.kind)} · ${String(e.data.term)} (도움 ${String(e.data.helpful)} · 해로움 ${String(e.data.harmful)})`,
          link: '/admin/search/rules',
          group_key: 'search-rules-retired',
          data: { ruleId: e.data.ruleId },
        }),
      ),
    );
  }
}
