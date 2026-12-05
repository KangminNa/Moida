import { BaseEntity, DomainEvent, RuleViolation, TableEntity, ValueList } from '../../platform';
import { TOPIC_STATUS, type TopicNew, type TopicRow } from '../search.tables';
import { TopicView } from './collect.view';

// 주제 칸 (search.topics, docs/검색.md 13e · 17장): (카테고리, 지역). 지역 ''은 전국.
// 리서처 에이전트가 수집을 마치며 새 칸을 알리면 후보(candidate)로 생기고, 관리자가 켜면(active) 매일 04:00에 모은다.
// 요청 글이 이 칸에 오면 requests를 센다 (매일 수집의 차례를 정할 때 쓴다)
export class Topic extends TableEntity<TopicRow, TopicNew> {
  static readonly CANDIDATE = 'search.topic.candidate';

  static open(
    fields: {
      spaceId: string;
      category: string;
      region: string;
      createdBy: TopicRow['created_by'];
    },
    now: Date,
  ): Topic {
    const category = fields.category.trim().toLowerCase();
    if (category.length === 0 || category.length > 30)
      throw new RuleViolation('카테고리는 1~30자예요');
    if (fields.region !== '' && !/^\d{2,10}$/.test(fields.region))
      throw new RuleViolation('지역은 행정구역 코드(숫자 2~10자리)이거나 비워요');
    const topic = new Topic(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        category,
        region: fields.region,
        status: fields.createdBy === 'owner' ? 'active' : 'candidate',
        created_by: fields.createdBy,
        requests: 0,
        created_at: now,
      },
      true,
    );
    if (fields.createdBy === 'ai')
      topic.record(
        new DomainEvent(Topic.CANDIDATE, 1, fields.spaceId, {
          topicId: topic.id,
          category,
          region: fields.region,
        }),
      );
    return topic;
  }

  static restore(row: TopicRow): Topic {
    return new Topic(row);
  }

  get status(): TopicRow['status'] {
    return this.row.status;
  }

  /** 칸 (카테고리, 지역): API 수집의 카드가 이 칸으로 들어간다 */
  cell(): { category: string; region: string } {
    return { category: this.row.category, region: this.row.region };
  }

  /** 요청 글이 이 칸에 왔다 */
  requested(): void {
    this.put('requests', this.row.requests + 1);
  }

  /** 관리자: 켜기(active) · 후보로 · 내리기(retired) */
  change(status: string): void {
    if (!ValueList.has(TOPIC_STATUS, status))
      throw new RuleViolation(`상태는 ${TOPIC_STATUS.join(' · ')} 중 하나예요`);
    this.put('status', status);
  }

  view(): TopicView {
    return new TopicView(this.row);
  }
}
