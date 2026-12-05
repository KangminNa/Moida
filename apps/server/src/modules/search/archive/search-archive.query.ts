import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  type Actor,
  type ArchiveFile,
  ArchiveQuery,
  type ArchiveRow,
  ArchiveTable,
  BaseQuery,
  Database,
} from '../../platform';
import { SearchRestore } from './search-restore';

// search의 보관 파일 (작업장 W5, docs/보관형식.md): 검색을 키운 내용만 표마다 JSON 하나로.
//   주제 칸 · 수집 출처(API 키는 빼고) · 카드 · 규칙 · 가중치 판(모든 판, 작다) · 골든 질문
// (약관은 W1a부터 account의 것이라 여기 없다. search.terms는 쓰지 않는 옛 표)
// 구독자 · 메일 주소 · 구독 · 회차 · 보낸 기록 · 클릭 · 쓰임 · 판정 · 시범 · 루프 · 글(카드로 다시 써진다) · 수집 일은 넣지 않는다
// (운영 데이터와 개인정보). 다른 모듈의 것을 가리키는 칸(task_id)과 넣지 않는 표를 가리키는 칸(collect_id)은 비운다
@Injectable()
export class SearchArchiveQuery extends BaseQuery implements OnModuleInit {
  constructor(
    db: Database,
    private readonly archive: ArchiveQuery,
  ) {
    super(db);
  }

  onModuleInit(): void {
    this.archive.register('search', (actor) => this.files(actor));
    this.archive.registerRestore('search', (files) => SearchRestore.read(files));
  }

  async files(actor: Actor): Promise<readonly ArchiveFile[]> {
    const space = (alias: string) =>
      actor.spaceId === null
        ? this.sql`TRUE`
        : this.sql`${this.sql(`${alias}.space_id`)} = ${actor.spaceId}`;
    const read = async (rows: Promise<{ row: ArchiveRow }[]>) => (await rows).map((r) => r.row);
    const P = (name: string) => `search/${name}.json`;
    return [
      ArchiveTable.file(
        P('topics'),
        await read(this.sql`
          SELECT to_jsonb(t) - 'space_id' AS row FROM search.topics t
          WHERE ${space('t')} ORDER BY t.id`),
      ),
      ArchiveTable.file(
        P('feeds'),
        await read(this.sql`
          SELECT to_jsonb(f) - 'space_id' - 'key_ciphertext' - 'key_nonce' AS row FROM search.feeds f
          WHERE ${space('f')} ORDER BY f.id`),
      ),
      ArchiveTable.file(
        P('cards'),
        await read(this.sql`
          SELECT (to_jsonb(c) - 'space_id') || '{"task_id": null, "collect_id": null}'::jsonb AS row
          FROM search.cards c WHERE ${space('c')} ORDER BY c.id`),
      ),
      ArchiveTable.file(
        P('rules'),
        await read(this.sql`
          SELECT (to_jsonb(r) - 'space_id') || '{"task_id": null}'::jsonb AS row
          FROM search.rules r WHERE ${space('r')} ORDER BY r.id`),
      ),
      ArchiveTable.file(
        P('weights'),
        await read(this.sql`
          SELECT to_jsonb(w) - 'space_id' AS row FROM search.weights w
          WHERE ${space('w')} ORDER BY w.seq`),
      ),
      ArchiveTable.file(
        P('goldens'),
        await read(this.sql`
          SELECT (to_jsonb(g) - 'space_id') || '{"task_id": null}'::jsonb AS row
          FROM search.goldens g WHERE ${space('g')} ORDER BY g.id`),
      ),
    ];
  }
}
