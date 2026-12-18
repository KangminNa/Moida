/** 허브 앱이 받는 입장권. 원문은 이 응답에 한 번만 실린다 */
export class EnterTicketView {
  constructor(
    private readonly ticket: string,
    private readonly expiresAt: Date,
  ) {}

  toJSON() {
    return { ticket: this.ticket, expiresAt: this.expiresAt.toISOString() };
  }
}
