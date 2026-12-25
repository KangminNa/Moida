import { BaseRequest } from '../base/base-request';

/** 끝낸 전체 백업 하나 (moida-admin backup done <크기>) */
export class BackupDoneInput extends BaseRequest {
  private static readonly BYTES = /^[1-9]\d{0,14}$/;

  private constructor(readonly bytes: number) {
    super();
  }

  static from(raw: unknown): BackupDoneInput {
    return BaseRequest.read(raw, (f) => {
      const bytes = f.text('bytes', 15);
      if (!BackupDoneInput.BYTES.test(bytes)) f.reject('bytes', '1 이상의 정수예요');
      return new BackupDoneInput(Number(bytes));
    });
  }
}
