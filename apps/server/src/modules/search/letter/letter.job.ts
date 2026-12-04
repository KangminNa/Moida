import { Injectable, Logger } from '@nestjs/common';
import { BaseJob, SystemActor } from '../../platform';
import { DeliveryService } from './delivery.service';
import { LetterQuery } from './letter.query';
import { LetterService } from './letter.service';
import { LetterClock } from './letter-clock.policy';

// 구독 메일의 하루 (docs/검색.md 13d · 17장, EVERY_MS마다, 두 번 불려도 같게). 공간마다:
//   ① 수집이 끝난 요청 글 회차를 다시 찾아 세운다 ② 글 일을 기다리는 회차를 본다
//   ③ 07:00(매주는 금요일)이 지났으면 그날 회차가 없는 흐름마다 회차를 만든다. 매일 수집이 아직 돌면 08:00까지 기다린다
//   ④ 자동 보내기가 켜져 있으면 ready를 보낸다. 끝으로 모든 공간의 보내기 줄을 보낸다
@Injectable()
export class SearchLetterJob extends BaseJob {
  static readonly EVERY_MS = 5 * 60_000;
  readonly name = 'search.letters';
  private readonly logger = new Logger(SearchLetterJob.name);

  constructor(
    private readonly letters: LetterQuery,
    private readonly service: LetterService,
    private readonly deliveries: DeliveryService,
  ) {
    super();
  }

  async run(): Promise<void> {
    const system = new SystemActor();
    const now = new Date();
    for (const spaceId of await this.letters.spaces(system)) {
      try {
        await this.tick(system, spaceId, now);
      } catch (error) {
        this.logger.warn(`구독 메일 ${spaceId}: ${error instanceof Error ? error.message : error}`);
      }
    }
    await this.deliveries.deliver(system, new Date());
  }

  private async tick(system: SystemActor, spaceId: string, now: Date): Promise<void> {
    for (const id of await this.letters.collected(system, spaceId))
      await this.service.afterCollect(system, spaceId, id, now);
    for (const id of await this.letters.idsIn(system, spaceId, 'writing'))
      await this.service.settle(system, spaceId, id, now);
    const slot = LetterClock.slot(now);
    const wait =
      LetterClock.waiting(now) && (await this.letters.dailyCollecting(system, spaceId, slot));
    for (const cadence of ['daily', 'weekly'] as const) {
      if (!LetterClock.due(cadence, now) || wait) continue;
      for (const stream of await this.letters.dueStreams(system, spaceId, cadence, slot))
        await this.service.open(system, spaceId, stream, slot, now);
    }
    await this.service.autoRelease(system, spaceId, now);
  }
}
