import type { Actor, ApprovedActor } from '../base/actor';

// 능력 (Moida 2 S1, docs/운영.md 8.1): 서버가 AI · 사람에게 여는 일 하나를 이름 · 효과 · 권한 · 입력 · 실행으로 선언한다.
// 모듈이 시작할 때 CapabilityRegistry에 등록하고, MCP 도구는 mcp 모듈이 등록부에서 만든다.
// 승인이 필요한지는 선언한 쪽이 아니라 효과(effects)에서 코어가 정한다 (CapabilityGate): 선언으로 승인을 피하지 못한다.
// 실행은 둘 중 하나다:
//   - 승인이 필요 없는 능력은 run이 바로 하고 답을 돌려준다
//   - 승인이 필요한 능력은 부를 때 target으로 대상의 지금 버전을 정해 승인을 올리고, 승인되면 runApproved가 실행한다.
//     결과는 지금처럼 그 모듈의 이벤트(approvalId · outcome)로 task에 간다 (task.CLAUDE.md "실행 결과")

/** 능력의 효과. 바깥으로 나가는 효과 · 권한을 넓히는 효과가 하나라도 있으면 승인을 거친다 */
export type CapabilityEffect =
  /** 읽기 */
  | 'read'
  /** Moida 안쪽 쓰기 (비공개 글 · 임시 줄 · 초안) */
  | 'write'
  /** 품질 · 비용 설정 (검토 횟수 · 엔진 · 모델): 대표가 정하고 알린다 (D1) */
  | 'tune'
  /** 공개 (글 · 앱 화면 · 앱 데이터 줄) */
  | 'publish'
  /** 배포 · 머지 */
  | 'deploy'
  /** 메일 · 메시지 보내기 */
  | 'send'
  /** 지우기 */
  | 'delete'
  /** 바깥 서비스에 쓰기 (API 커넥터의 쓰기 · 사이트의 마지막 버튼) */
  | 'outbound'
  /** 권한 넓히기 (커넥터 · 허용 출처 · 플러그인 · 에이전트 권한 · 한도): 늘 관리자 승인 */
  | 'grant';

/** 승인을 받을 대상. version은 승인한 뒤 바뀌었는지 볼 버전 */
export interface CapabilityTarget {
  readonly kind: string;
  readonly id: string;
  readonly version: number;
}

/** 승인된 부름: 부를 때 남긴 입력(서버가 올린 승인이면 null) · 승인에 실린 값(payload) · 승인한 대상 */
export interface ApprovedCall {
  readonly input: Readonly<Record<string, unknown>> | null;
  readonly payload: Readonly<Record<string, unknown>> | null;
  readonly target: CapabilityTarget;
}

export abstract class BaseCapability<I = unknown> {
  /** 능력 이름 (예: blog.post.publish). 승인의 동작 이름과 같다. MCP 도구 이름은 점을 밑줄로 바꾼 것 */
  abstract readonly name: string;
  abstract readonly effects: readonly CapabilityEffect[];
  /** 필요한 권한 (Actor 상수) */
  abstract readonly scope: string;
  /** 입력 모양 (JSON Schema: 형식 · 길이만, 설명은 그 모듈의 tools.ko.json). 승인을 거치는 능력의 request_id · note는 mcp가 더한다 */
  abstract readonly inputSchema: Readonly<Record<string, unknown>>;
  /**
   * AI에게 MCP 도구로 여는가. 서버만 승인을 올리는 능력(대화의 앱 배포 · 앱 코드 공개)은 false:
   * 도구가 없고 target도 없어도 되며, 승인되면 같은 길(runApproved)로 실행된다
   */
  readonly exposed: boolean = true;

  /** 받은 입력을 읽는다 (BaseRequest.read). 틀리면 400 */
  abstract input(raw: unknown): I;

  /** 승인을 거치는 능력: 대상과 그 지금 버전 (볼 수 없으면 NotFound) */
  target?(actor: Actor, input: I): Promise<CapabilityTarget>;

  /** 승인이 필요 없는 능력: 바로 실행하고 답 */
  run?(actor: Actor, input: I): Promise<object>;

  /** 승인을 거치는 능력: 승인한 뒤 에이전트가 부른다. 두 번 불려도 결과가 같아야 한다 */
  runApproved?(actor: ApprovedActor, call: ApprovedCall): Promise<void>;

  /** MCP 도구 이름 */
  get toolName(): string {
    return this.name.replaceAll('.', '_');
  }
}
