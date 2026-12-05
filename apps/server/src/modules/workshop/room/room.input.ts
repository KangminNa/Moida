import { BaseRequest, type ColumnReaders, type Unchecked } from '../../platform';
import type { RoomRow } from '../workshop.tables';

// 작업 입력 (docs/작업장.md 12.4). 주인만. 뜻(길이)은 Room의 RULES가, 프로젝트가 있는지는 Service가 본다

/** 주인이 정하는 칸. 보내지 않은 칸은 그대로 */
const COLUMNS: ColumnReaders<RoomRow> = {
  name: (f, n) => f.text(n, 200),
  goal: (f, n) => f.optionalText(n, 2000) ?? '',
  /** null · ""은 프로젝트에서 빼기 */
  project_id: (f, n) => (f.optionalText(n, 36) === null ? null : f.uuid(n)),
};

/** 만들기 { requestId, kind, name, goal?, projectId? } */
export class CreateRoomInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly kind: string,
    readonly fields: Partial<Unchecked<RoomRow>>,
  ) {
    super();
  }

  static from(raw: unknown): CreateRoomInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new CreateRoomInput(f.uuid('requestId'), f.text('kind', 20), f.columns(COLUMNS, ['name'])),
    );
  }
}

/** 고치기 { version, name?, goal?, projectId?, archived? } */
export class EditRoomInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly changes: Partial<Unchecked<RoomRow>>,
    readonly archived: boolean | null,
  ) {
    super();
  }

  static from(id: string, raw: unknown): EditRoomInput {
    const body = { ...((raw ?? {}) as object), id } as Record<string, unknown>;
    return BaseRequest.read(
      body,
      (f) =>
        new EditRoomInput(
          f.uuid('id'),
          f.version(),
          f.columns(COLUMNS),
          body.archived === undefined ? null : f.boolean('archived'),
        ),
    );
  }
}

/** 목록 ?project= */
export class RoomListInput extends BaseRequest {
  private constructor(readonly projectId: string | null) {
    super();
  }

  static from(raw: unknown): RoomListInput {
    return BaseRequest.read(
      raw,
      (f) => new RoomListInput(f.optionalText('project', 36) === null ? null : f.uuid('project')),
    );
  }
}

/** 작업 id 하나 */
export class RoomIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: string): RoomIdInput {
    return BaseRequest.read({ id }, (f) => new RoomIdInput(f.uuid('id')));
  }
}
