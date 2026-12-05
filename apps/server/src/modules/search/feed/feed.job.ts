import { Injectable, Logger } from '@nestjs/common';
import { BaseJob, SystemActor } from '../../platform';
import { LetterClock } from '../letter/letter-clock.policy';
import { FeedQuery } from './feed.query';
import { FeedService } from './feed.service';

// API 수집의 하루 (docs/검색.md 13f, EVERY_MS마다, 두 번 불려도 같게): 03시(Asia/Seoul)에 켠 칸의 켠 API를 하루 한 번씩.
// 04시에 리서처 에이전트의 매일 수집(SearchCollectJob)이 돌기 전에 카드를 채워 둔다. AI 없음 (원칙 6)
@Injectable()
export class SearchFeedJob extends BaseJob {
  static readonly EVERY_MS = 10 * 60_000;
  static readonly HOUR = 3;
  readonly name = 'search.feeds';
  private readonly logger = new Logger(SearchFeedJob.name);

  constructor(
    private readonly query: FeedQuery,
    private readonly service: FeedService,
  ) {
    super();
  }

  async run(): Promise<void> {
    const now = new Date();
    if (LetterClock.hour(now) !== SearchFeedJob.HOUR) return;
    const system = new SystemActor();
    for (const spaceId of await this.query.spaces(system)) {
      try {
        const due = await this.query.due(system, spaceId, LetterClock.slot(now));
        await this.service.runDaily(system, spaceId, due, now);
      } catch (error) {
        this.logger.warn(`API 수집 ${spaceId}: ${error instanceof Error ? error.message : error}`);
      }
    }
  }
}
