import { BaseRequest } from '../../platform';
import { RoomKey } from './room-key';

// 참여자의 AI 토큰 입력 (작업장 W3d, docs/작업장.md 14.4)

/** 새 토큰 (POST api/rooms/:id/keys { requestId, label }) */
export class RoomKeyInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly label: string,
  ) {
    super();
  }

  static from(raw: unknown): RoomKeyInput {
    return BaseRequest.read(
      raw,
      (f) => new RoomKeyInput(f.text('requestId', 100), f.text('label', RoomKey.LABEL_MAX)),
    );
  }
}
