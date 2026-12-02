// 바로 하는 능력의 답 (MCP라 snake_case). 능력이 돌려준 모양 그대로 싣는다.
// 승인을 거치는 능력의 답은 결재의 ApprovalRequestedView (approval_id · status pending)
export class CapabilityDoneView {
  constructor(private readonly result: object) {}

  toJSON() {
    return this.result;
  }
}
