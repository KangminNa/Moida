import {
  BaseEntity,
  RuleViolation,
  SealedSecret,
  type SecretBox,
  TableEntity,
  ValueList,
} from '../../platform';
import {
  AI_LOGIN_TOOL,
  type AiLoginMethod,
  type AiLoginNew,
  type AiLoginRow,
  type AiLoginTool,
} from '../task.tables';
import { AiLoginVersionView, AiTokenView, AiToolView } from './ai-login.view';
import { Engines } from './engines';

// AI 도구의 로그인 하나. 콘솔에서 넣거나 웹 로그인으로 받은 자격을 서버 키로 잠가 두었다가 러너에게 건넨다.
// 푸는 곳은 tokenView() 하나뿐이고, 화면에는 만료와 연결 확인 결과만 보인다.
// 자격의 모양 · 기간 · 갱신 토큰이 바뀌는지는 엔진 목록이 정한다 (task/engines.json, 리팩토링 E1):
//   Claude는 setup-token의 토큰 한 줄(저장한 날부터 1년), Codex는 auth.json 내용(스스로 갱신해 만료를 알 수 없다, expires_at null)
// 방식 (2026-12-01, method): 구독 로그인(subscription) 또는 API 키(api_key). 도구마다 로그인은 하나라 새로 넣은 것이 방식을 바꾼다.
//   API 키는 바뀌지 않고 만료도 모른다(expires_at null). 구독 사용률(5시간 · 7일)로 쉬지 않는다 (AgentRepository.usage)
export class AiLogin extends TableEntity<AiLoginRow, AiLoginNew> {
  static readonly SUBSCRIPTION: AiLoginMethod = 'subscription';
  static readonly API_KEY: AiLoginMethod = 'api_key';

  static open(
    spaceId: string,
    tool: string,
    sealed: SealedSecret,
    now: Date,
    method: AiLoginMethod = AiLogin.SUBSCRIPTION,
  ): AiLogin {
    AiLogin.assertTool(tool);
    return new AiLogin(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        tool,
        method,
        secret: sealed.ciphertext,
        nonce: sealed.nonce,
        expires_at: AiLogin.termOf(tool, method, now),
        created_at: now,
      },
      true,
    );
  }

  /** 넣은 날부터의 만료: API 키는 모른다 (null), 구독 로그인은 엔진 목록의 기간 */
  private static termOf(tool: string, method: AiLoginMethod, now: Date): Date | null {
    return method === AiLogin.API_KEY ? null : Engines.of(tool).login.termFrom(now);
  }

  static restore(row: AiLoginRow): AiLogin {
    return new AiLogin(row);
  }

  /** 실행 뒤 바뀐 자격을 되돌려 쓰는 도구인가. 아니면 RuleViolation */
  static assertRotating(tool: string): void {
    if (!Engines.of(tool).login.rotating)
      throw new RuleViolation(`${tool}의 자격은 실행해도 바뀌지 않아요`);
  }

  /** 도구가 로그인을 받는가 (task.ai_logins의 값 목록). 아니면 RuleViolation */
  static assertTool(tool: string): asserts tool is AiLoginTool {
    if (!ValueList.has(AI_LOGIN_TOOL, tool))
      throw new RuleViolation(`로그인할 수 있는 도구는 ${AI_LOGIN_TOOL.join(' · ')}예요`);
  }

  get tool(): string {
    return this.row.tool;
  }

  get method(): AiLoginMethod {
    return this.row.method;
  }

  /**
   * 같은 로그인의 갱신된 자격으로 바꾼다 (CLI가 실행 중에 토큰을 갱신했다). 로그인은 그대로라
   * 만료와 연결 확인 결과는 둔다. 판은 저장할 때 오른다: 늦게 온 옛 자격은 판이 맞지 않아 덮지 못한다.
   * API 키는 바뀌지 않는다: 그 사이 키로 바꿨으면 구독 자격으로 덮지 않는다. 다른 계정의 자격도 받지 않는다 (2026-12-25)
   */
  refresh(credential: string, box: SecretBox): void {
    if (this.row.method === AiLogin.API_KEY)
      throw new RuleViolation('API 키 로그인은 실행해도 바뀌지 않아요');
    Engines.of(this.row.tool).login.assertSameAccount(box.open(this.sealed), credential);
    this.seal(box.seal(credential));
  }

  /** 새 토큰으로 바꾼다. 앞 토큰의 만료와 확인 결과는 새 토큰의 것이 아니다 */
  replace(sealed: SealedSecret, now: Date, method: AiLoginMethod = AiLogin.SUBSCRIPTION): void {
    this.seal(sealed);
    this.put('method', method);
    this.put('expires_at', AiLogin.termOf(this.row.tool, method, now));
    this.put('checked_at', null);
    this.put('last_error', null);
  }

  /** 연결 확인의 결과. error가 null이면 성공 */
  noteTest(error: string | null, now: Date): void {
    this.put('checked_at', now);
    this.put('last_error', error);
  }

  /** 지금 서버 키로 다시 잠근다. 이미 지금 키면 false */
  reseal(box: SecretBox): boolean {
    const resealed = box.reseal(this.sealed);
    if (resealed === null) return false;
    this.seal(resealed);
    return true;
  }

  assertUsable(now: Date): void {
    if (!this.usableAt(now))
      throw new RuleViolation('만료된 토큰이에요. 콘솔의 AI 메뉴에서 새로 넣어 주세요');
  }

  /** 콘솔이 보는 도구 하나. 토큰은 다시 보내지 않는다 */
  view(now: Date): AiToolView {
    return new AiToolView(this.row.tool, this.row, this.usableAt(now));
  }

  /** 토큰을 풀어 러너에게 건넨다. 만료됐으면 건네지 않는다 */
  tokenView(now: Date, box: SecretBox): AiTokenView {
    this.assertUsable(now);
    return new AiTokenView(box.open(this.sealed), this.row);
  }

  /** 저장한 뒤의 판 */
  versionView(): AiLoginVersionView {
    return new AiLoginVersionView(this.row);
  }

  private get sealed(): SealedSecret {
    return new SealedSecret(this.row.secret, this.row.nonce);
  }

  /** 지금 쓸 수 있는가. 저장한 날부터 세므로 실제 토큰이 이보다 오래 가지는 않는다 */
  private usableAt(now: Date): boolean {
    const expires = this.row.expires_at;
    return expires === null || expires.getTime() > now.getTime();
  }

  private seal(sealed: SealedSecret): void {
    this.put('secret', sealed.ciphertext);
    this.put('nonce', sealed.nonce);
  }
}
