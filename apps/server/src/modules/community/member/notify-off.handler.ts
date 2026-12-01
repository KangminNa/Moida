import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { MemberService } from './member.service';

// 메일의 해지 링크로 회원 알림 메일을 끊었다 (메일 플러그인의 plugin.email.notify_off { appId, memberId }, 2026-11-29):
// 회원의 받기를 끈다. 내 정보의 "알림 메일 받기"가 메일 플러그인의 목록과 어긋나지 않게. 두 번 받아도 같다
@Injectable()
export class NotifyOffHandler extends BaseHandler {
  static readonly TOPIC = 'plugin.email.notify_off';

  constructor(private readonly members: MemberService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const { appId, memberId } = event.data as { appId?: unknown; memberId?: unknown };
    if (typeof appId !== 'string' || typeof memberId !== 'string') return;
    await this.members.notifyOff(new SystemActor(), appId, memberId);
  }
}

// 앱 소식 메일의 해지 링크로 끊었다 (plugin.email.app_news_off { appId, memberId }, 2026-12-01): 회원의 앱 소식 받기를 끈다
@Injectable()
export class AppNewsOffHandler extends BaseHandler {
  static readonly TOPIC = 'plugin.email.app_news_off';

  constructor(private readonly members: MemberService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const { appId, memberId } = event.data as { appId?: unknown; memberId?: unknown };
    if (typeof appId !== 'string' || typeof memberId !== 'string') return;
    await this.members.notifyOff(new SystemActor(), appId, memberId, true);
  }
}
