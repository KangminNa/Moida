import { TableRepository } from '../../platform';
import { suggestions } from '../workshop.schema';
import type { SuggestionRow } from '../workshop.tables';
import { Suggestion } from './suggestion';

// workshop.suggestions ↔ Suggestion (닫기만. 넣기는 결과물의 저장소가 판과 함께)
export class SuggestionRepository extends TableRepository<SuggestionRow, Suggestion> {
  protected readonly table = suggestions;
  protected readonly noun = '제안';

  protected toEntity(row: SuggestionRow): Suggestion {
    return Suggestion.restore(row);
  }
}
