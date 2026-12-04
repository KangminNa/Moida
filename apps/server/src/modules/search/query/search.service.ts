import { Injectable } from '@nestjs/common';
import { type Actor, AttemptLimiter, BaseService, Database, NotFound } from '../../platform';
import type { SearchInput, SearchPlace } from './search.input';
import { SearchQuery } from './search.query';
import type { SearchResultView } from './search.view';
import { SearchRecord } from './search-record';
import { SearchRecordRepository } from './search-record.repository';

// 검색 (docs/검색.md 4장 ①~⑤): 모집단을 정하고(읽기, 트랜잭션 밖) 기록 · 모집단을 한 트랜잭션에 남긴다.
// 방문자는 기본 도메인의 공간에서 공개 카드만, 곳(IP)마다 시도 제한. 관리자 · 읽기 권한을 가진 요청자는 비공개까지
@Injectable()
export class SearchService extends BaseService {
  /** 방문자: 곳마다 1분에 30번 */
  private readonly visitors = new AttemptLimiter(30, 60_000);

  constructor(
    db: Database,
    private readonly searches: SearchQuery,
  ) {
    super(db);
  }

  async search(
    actor: Actor,
    req: SearchInput,
    place: SearchPlace | null,
  ): Promise<SearchResultView> {
    const own = actor.spaceId;
    if (own === null) this.visitors.hit(AttemptLimiter.place(place?.ip ?? ''));
    const spaceId = own ?? place?.spaceId ?? null;
    if (spaceId === null) throw new NotFound('없는 주소예요');
    const now = new Date();
    const found = await this.searches.collect(
      spaceId,
      req,
      own !== null && actor.canSeePrivate(),
      now,
    );
    const r = found.reading;
    await this.transaction(async (tx) => {
      const records = new SearchRecordRepository(tx);
      await records.keepPopulation(spaceId, {
        hash: found.hash,
        cardIds: [...found.top, ...found.related].map((s) => s.card.id),
        weightsSeq: found.weightsSeq,
        rulesDigest: r.rulesDigest,
      });
      await records.save(
        SearchRecord.open(
          {
            spaceId,
            q: req.q,
            key: r.key,
            reading: {
              words: r.words,
              region: r.region,
              from: r.from,
              to: r.to,
              categories: r.categories,
              related: r.related,
            },
            populationHash: found.hash,
            size: found.top.length + found.related.length,
            actorKind: actor.kind,
          },
          now,
        ),
      );
    });
    return SearchQuery.view(found);
  }
}
