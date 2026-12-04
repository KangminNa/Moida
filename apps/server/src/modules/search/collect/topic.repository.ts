import { TableRepository } from '../../platform';
import { topics } from '../search.schema';
import type { TopicRow } from '../search.tables';
import { Topic } from './topic';

// search.topics ↔ Topic
export class TopicRepository extends TableRepository<TopicRow, Topic> {
  protected readonly table = topics;
  protected readonly noun = '주제 칸';

  protected toEntity(row: TopicRow): Topic {
    return Topic.restore(row);
  }

  /** (카테고리, 지역)의 칸 (잠금). 없을 수 있는 자리라 advisory 잠금으로 줄 세운다 */
  async cell(spaceId: string, category: string, region: string): Promise<Topic | null> {
    const c = category.trim().toLowerCase();
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`search.topics:${spaceId}:${c}:${region}`}, 0))`;
    return this.findOne({ space_id: spaceId, category: c, region }, { lock: true });
  }
}
