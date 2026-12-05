import { type ArchiveFile, ArchiveTableSet, type ArchiveTableSpec } from '../../platform';

/** 표 하나의 약속 (모두 id 열쇠 · 공간 칸이 있다) */
const spec = (
  name: string,
  label: string,
  refs: ArchiveTableSpec['refs'] = [],
): ArchiveTableSpec => ({ name, table: `search.${name}`, label, key: 'id', spaced: true, refs });

// 복원에서 search의 몫 (작업장 W5, docs/보관형식.md). 표마다 줄을 그대로 넣는다 (ArchiveTableSet). 이벤트를 남기지 않는다.
// 수집 출처의 API 키는 백업에 없다: 복원한 뒤 다시 넣어야 그 출처가 돈다
export class SearchRestore extends ArchiveTableSet {
  /** 넣는 순서: 가리킴을 받는 것 먼저 */
  static readonly SPECS: readonly ArchiveTableSpec[] = [
    spec('topics', '주제 칸'),
    spec('feeds', '수집 출처', [['topic_id', 'topics', false]]),
    spec('cards', '카드', [
      ['feed_id', 'feeds', true],
      ['replaced_by', 'cards', true],
    ]),
    spec('rules', '규칙'),
    spec('weights', '가중치 판'),
    spec('goldens', '골든 질문'),
  ];

  static read(files: readonly ArchiveFile[]): SearchRestore {
    const S = SearchRestore.SPECS;
    return new SearchRestore(S, ArchiveTableSet.tables('search', S, files));
  }

  override get notes(): readonly string[] {
    return (this.rows.get('feeds')?.length ?? 0) > 0
      ? ['수집 출처의 API 키는 백업에 없어요. 콘솔 검색 › 수집에서 다시 넣어요']
      : [];
  }
}
