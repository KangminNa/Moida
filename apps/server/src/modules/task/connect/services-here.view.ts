/** 붙여 둔 서비스 하나 (Moida 앱의 연결 화면). 주소 · 토큰 · 오류 글은 싣지 않는다 */
export interface ServiceHere {
  readonly id: string;
  readonly title: string;
  readonly kind: 'mcp' | 'api';
  /** ready · off(꺼 둠) · login(로그인 필요) · key(키 필요) · changed(도구가 바뀜) · failed(확인 실패) · waiting(확인 전) */
  readonly state: 'ready' | 'off' | 'login' | 'key' | 'changed' | 'failed' | 'waiting';
  /** 쓸 수 있는 도구 · 동작의 수 */
  readonly tools: number;
  /** 사람이 직접 하는 일이라 꺼 둔 도구의 수 */
  readonly held: number;
}

/** services_here의 답 */
export class ServicesHereView {
  constructor(
    private readonly services: readonly ServiceHere[],
    /** 서비스를 찾고 더할 수 있는가 (관리자) */
    private readonly canAdd: boolean,
  ) {}

  toJSON() {
    return { services: this.services, can_add: this.canAdd };
  }
}
