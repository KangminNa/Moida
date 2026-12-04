import { BaseEntity, TableEntity } from '../../platform';
import type { QueryNew, QueryRow } from '../search.tables';

// 검색 기록 한 줄 (search.queries, 추가만). 누가 물었는지(가입한 사람 · IP)는 남기지 않고 쪽(owner · ai · reader)만
export class SearchRecord extends TableEntity<QueryRow, QueryNew> {
  static open(
    fields: {
      spaceId: string;
      q: string;
      key: string;
      reading: Readonly<Record<string, unknown>>;
      populationHash: string;
      size: number;
      actorKind: string;
      /** 시범 중이면 그 견주기와 쪽 (지금 판으로 찾은 검색도 적어 같은 기간을 견준다) */
      pilot: { trialId: string; arm: 'now' | 'pilot' } | null;
    },
    now: Date,
  ): SearchRecord {
    return new SearchRecord(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        q: fields.q,
        key: fields.key,
        reading: { ...fields.reading },
        population_hash: fields.populationHash,
        size: fields.size,
        asked_by: SearchRecord.askedBy(fields.actorKind),
        created_at: now,
        trial_id: fields.pilot?.trialId ?? null,
        arm: fields.pilot?.arm ?? null,
      },
      true,
    );
  }

  static restore(row: QueryRow): SearchRecord {
    return new SearchRecord(row);
  }

  /** 요청자 종류 → 쪽: 작업 토큰은 ai, 관리자 · 기기 · 서버 자신은 owner, 가입한 사람은 reader */
  private static askedBy(kind: string): QueryRow['asked_by'] {
    if (kind === 'agent') return 'ai';
    if (kind === 'owner' || kind === 'device' || kind === 'system') return 'owner';
    return kind === 'reader' ? 'reader' : 'visitor';
  }
}
