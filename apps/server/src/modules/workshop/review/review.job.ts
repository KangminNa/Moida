import { Injectable, Logger } from '@nestjs/common';
import { BaseJob, SystemActor } from '../../platform';
import { ReviewQuery } from './review.query';
import { ReviewService } from './review.service';

// 검토 마감 (docs/작업장.md 14.6, EVERY_MS마다, 두 번 불려도 같게): 모은 시간이 지난 검토는 일을 열거나 건너뛰고,
// 시간이 지난 열린 검토는 failed
@Injectable()
export class ReviewJob extends BaseJob {
  static readonly EVERY_MS = 60_000;
  readonly name = 'workshop.review';
  private readonly logger = new Logger(ReviewJob.name);

  constructor(
    private readonly reviews: ReviewQuery,
    private readonly service: ReviewService,
  ) {
    super();
  }

  async run(): Promise<void> {
    const system = new SystemActor();
    const now = new Date();
    for (const due of await this.reviews.due(system, now)) {
      try {
        await this.service.advance(system, due.spaceId, due.id, now);
      } catch (error) {
        this.logger.warn(`검토 ${due.id}: ${error instanceof Error ? error.message : error}`);
      }
    }
  }
}
