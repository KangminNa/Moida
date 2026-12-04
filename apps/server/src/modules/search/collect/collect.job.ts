import { Injectable, Logger } from '@nestjs/common';
import { BaseJob, SystemActor } from '../../platform';
import { LetterQuery } from '../letter/letter.query';
import { LetterClock } from '../letter/letter-clock.policy';
import { CollectQuery } from './collect.query';
import { CollectService } from './collect.service';

// 수집의 하루 (docs/검색.md 17장, EVERY_MS마다, 두 번 불려도 같게). 공간마다:
//   ① 1시간 안에 끝나지 않은 수집을 failed로 ② 04:00~06:00(Asia/Seoul)이면 오늘 모을 칸을 차례대로 연다
//   (하루 수집 한도의 80%까지, 러너의 동시 일 수가 실제로 도는 수를 정한다)
@Injectable()
export class SearchCollectJob extends BaseJob {
  static readonly EVERY_MS = 10 * 60_000;
  private static readonly SEARCH_DAYS = 7;
  readonly name = 'search.collects';
  private readonly logger = new Logger(SearchCollectJob.name);

  constructor(
    private readonly letters: LetterQuery,
    private readonly collects: CollectQuery,
    private readonly service: CollectService,
  ) {
    super();
  }

  async run(): Promise<void> {
    const system = new SystemActor();
    const now = new Date();
    for (const spaceId of await this.letters.spaces(system)) {
      try {
        await this.service.expire(system, spaceId, now);
        if (!LetterClock.collecting(now)) continue;
        const since = new Date(now.getTime() - SearchCollectJob.SEARCH_DAYS * 86_400_000);
        const cells = await this.collects.dailyCells(system, spaceId, LetterClock.slot(now), since);
        await this.service.openDaily(system, spaceId, cells, now);
      } catch (error) {
        this.logger.warn(`검색 수집 ${spaceId}: ${error instanceof Error ? error.message : error}`);
      }
    }
  }
}
