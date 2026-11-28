import { BaseRequest } from '../../platform';

/** MCP use_skill { name }: 쓸 스킬의 이름 (지시문의 "쓸 수 있는 스킬"에서) */
export class UseSkillInput extends BaseRequest {
  private static readonly NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

  private constructor(readonly name: string) {
    super();
  }

  static from(raw: unknown): UseSkillInput {
    return BaseRequest.read(raw, (f) => {
      const name = f.text('name', 40);
      if (!UseSkillInput.NAME.test(name))
        f.reject('name', '스킬 이름은 영문 소문자 · 숫자 · -예요');
      return new UseSkillInput(name);
    });
  }
}
