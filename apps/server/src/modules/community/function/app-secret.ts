import {
  BaseEntity,
  RuleViolation,
  SealedSecret,
  type SecretBox,
  TableEntity,
} from '../../platform';
import type { AppSecretNew, AppSecretRow } from '../community.tables';

// 앱 함수의 비밀값 하나 (community.app_secrets, docs/앱함수.md 4장). 관리자가 콘솔에서 넣고(원칙 8: AI를 거치지 않는다)
// 서버 키로 잠가 둔다. 푸는 곳은 호출 하나를 함수 칸에 맡길 때(openFor)뿐이고, 화면에는 이름과 바꾼 때만 나간다.
// 이름은 그 앱의 moida.json secrets에 적은 것만 받는다 (적지 않은 이름의 값은 함수에 가지 않는다).
export class AppSecret extends TableEntity<AppSecretRow, AppSecretNew> {
  static readonly VALUE_MAX = 8192;

  static open(
    spaceId: string,
    appId: string,
    name: string,
    value: string,
    box: SecretBox,
    now: Date,
  ): AppSecret {
    AppSecret.assertValue(value);
    const sealed = box.seal(value);
    return new AppSecret(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        app_id: appId,
        name,
        ciphertext: sealed.ciphertext,
        nonce: sealed.nonce,
        created_at: now,
        updated_at: now,
      },
      true,
    );
  }

  static restore(row: AppSecretRow): AppSecret {
    return new AppSecret(row);
  }

  /** 넣을 이름이 그 앱이 선언한 이름인가. 아니면 RuleViolation */
  static assertDeclared(name: string, declared: readonly string[]): void {
    if (!declared.includes(name))
      throw new RuleViolation(`moida.json의 secrets에 적지 않은 이름이에요: ${name}`);
  }

  get name(): string {
    return this.row.name;
  }

  /** 새 값으로 바꾼다 */
  replace(value: string, box: SecretBox, now: Date): void {
    AppSecret.assertValue(value);
    const sealed = box.seal(value);
    this.put('ciphertext', sealed.ciphertext);
    this.put('nonce', sealed.nonce);
    this.put('updated_at', now);
  }

  /** 지금 서버 키로 다시 잠근다 (서버 키 교체). 이미 지금 키면 false */
  reseal(box: SecretBox): boolean {
    const resealed = box.reseal(new SealedSecret(this.row.ciphertext, this.row.nonce));
    if (resealed === null) return false;
    this.put('ciphertext', resealed.ciphertext);
    this.put('nonce', resealed.nonce);
    return true;
  }

  /** 값을 푼다: 호출 하나를 함수 칸에 맡길 때만 (기록 · View에 싣지 않는다) */
  openFor(box: SecretBox): string {
    return box.open(new SealedSecret(this.row.ciphertext, this.row.nonce));
  }

  private static assertValue(value: string): void {
    if (value.length === 0 || value.length > AppSecret.VALUE_MAX)
      throw new RuleViolation(`비밀값은 1~${AppSecret.VALUE_MAX}자예요`);
  }
}
