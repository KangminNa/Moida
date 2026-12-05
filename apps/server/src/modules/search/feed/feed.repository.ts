import { Rule, TableRepository } from '../../platform';
import { feeds } from '../search.schema';
import type { FeedRow } from '../search.tables';
import { Feed } from './feed';

// search.feeds ↔ Feed
export class FeedRepository extends TableRepository<FeedRow, Feed> {
  protected readonly table = feeds;
  protected readonly noun = 'API 수집';

  protected toEntity(row: FeedRow): Feed {
    return Feed.restore(row);
  }

  /** 서비스 키가 있는 것 (서버 키 바꾸기) */
  keyed(): Promise<Feed[]> {
    return this.find({ key_ciphertext: Rule.set }, { order: ['id'], lock: true });
  }
}
