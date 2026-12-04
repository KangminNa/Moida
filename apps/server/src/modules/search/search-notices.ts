import { Injectable, type OnModuleInit } from '@nestjs/common';
import { NoticeCatalog, NoticeKind } from '../platform';
import { Topic } from './collect/topic';
import { Issue } from './letter/issue';
import { Rule } from './rule/rule';
import { Trial } from './trial/trial';

// search가 알리는 것 (docs/검색.md 13c). 어디로 · 언제 보낼지는 platform이 정한다.
//   견주기 통과(즉시): 견주기 · 시범을 지나 반영을 기다린다. 관리자가 반영 · 버리기 전까지 한 줄
//   AI 규칙 내림(묶어서): 해로움이 쌓여 서버가 AI가 쓴 규칙을 내렸다
//   구독 메일 회차(묶어서, 13d): 보내기를 기다리는 회차. 자동 보내기가 켜져 있으면 곧 나가니 묶어서만
//   주제 칸 후보(묶어서, 17장): 리서처 에이전트가 새 칸을 올렸다. 켜면 매일 모은다
@Injectable()
export class SearchNotices implements OnModuleInit {
  static readonly TRIAL_WON = Trial.WON;
  static readonly RULE_RETIRED = Rule.RETIRED;
  static readonly ISSUE_READY = Issue.READY;
  static readonly TOPIC_CANDIDATE = Topic.CANDIDATE;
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
    this.catalog.define(
      new NoticeKind(SearchNotices.ISSUE_READY, '검색 구독 메일 회차', NoticeKind.DIGEST).from(
        [Issue.READY],
        (e) => ({
          title: '보낼 구독 메일 회차가 있어요',
          body: `${String(e.data.q ?? '').slice(0, 100)} (${String(e.data.cadence)})`,
          link: '/admin/search/letters',
          group_key: 'search-issues-ready',
          data: { issueId: e.data.issueId },
        }),
      ),
    );
    this.catalog.define(
      new NoticeKind(SearchNotices.TOPIC_CANDIDATE, '검색 주제 칸 후보', NoticeKind.DIGEST).from(
        [Topic.CANDIDATE],
        (e) => ({
          title: '새 주제 칸 후보가 있어요',
          body: `${String(e.data.category)}${e.data.region ? ` · ${String(e.data.region)}` : ' · 전국'}`,
          link: '/admin/search/collects',
          group_key: 'search-topics-candidate',
          data: { topicId: e.data.topicId },
        }),
      ),
    );
  }
}
